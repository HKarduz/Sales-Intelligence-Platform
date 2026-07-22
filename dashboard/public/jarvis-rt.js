/* A.D.A. — main Realtime voice engine (gpt-realtime) with full features:
 *   - WebRTC voice (unified interface via /api/realtime-session; browser holds no key)
 *   - All ADA tools (Salesforce + Glyphic + Letter AI) via /api/jarvis-tool
 *   - Typed input too (sent as a conversation item)
 *   - Recents drawer, per-user memory persistence (/api/jarvis-remember), and
 *     memory recall (past conversation seeded as context on connect)
 *
 * Classic ADA (jarvis.js) is unchanged and lives at /jarvis-classic.html.
 */
(function () {
  "use strict";

  var pc = null, dc = null, micStream = null, connected = false, connecting = false;
  var conversationId = null;        // current saved-conversation id (null = new)
  var seedMessages = [];            // prior turns to seed as context on connect
  var lastUserText = "";            // most recent user utterance (voice or typed)
  var adaText = "";                 // accumulating assistant transcript this turn
  var adaLineEl = null;
  var userLineById = {};            // voice-turn placeholder lines keyed by item_id (keeps order)

  var $ = function (id) { return document.getElementById(id); };
  var elConnect = $("rt-connect"), elHangup = $("rt-hangup");
  var elState = $("rt-state"), elDot = $("rt-dot"), elOrb = $("orb-status");
  var elTranscript = $("transcript"), elAudio = $("rt-audio");
  var elForm = $("chat-form"), elInput = $("chat-input");
  var elRecentsList = $("recents-list"), elDrawer = $("recents-drawer"), elScrim = $("recents-scrim");

  function setState(text, mode) {
    if (elState) elState.textContent = text;
    if (elDot) elDot.className = "rt-dot" + (mode ? " " + mode : "");
    if (elOrb) elOrb.textContent = (mode === "live") ? "LISTENING" : (mode === "err" ? "ERROR" : "OFFLINE");
  }
  function addLine(who, text) {
    if (!elTranscript) return null;
    var d = document.createElement("div");
    d.className = "msg " + (who === "you" ? "user" : "jarvis");
    var w = document.createElement("span"); w.className = "who"; w.textContent = (who === "you" ? "YOU" : "A.D.A.");
    var body = document.createElement("span"); body.textContent = text || "";
    d.appendChild(w); d.appendChild(body);
    elTranscript.appendChild(d);
    elTranscript.scrollTop = elTranscript.scrollHeight;
    return body;   // return the body span so a streaming line can be updated
  }
  function appendAda(delta) {
    if (!delta) return;
    adaText += delta;
    if (!adaLineEl) adaLineEl = addLine("ada", "");
    if (adaLineEl) { adaLineEl.textContent = adaText; elTranscript.scrollTop = elTranscript.scrollHeight; }
  }

  // ---- Orb visual — ported verbatim from classic ADA so it looks identical --
  var orbCanvas = $("jarvis-orb"), orbCtx = orbCanvas ? orbCanvas.getContext("2d") : null;
  var audioCtx = null, micAnalyser = null, remoteAnalyser = null, micFreq = null, remoteFreq = null;
  var orbRAF = null, orbT0 = (typeof performance !== "undefined" ? performance.now() : Date.now());
  var micLevelSm = 0, remoteLevelSm = 0;
  var CYAN = [200, 230, 237], AMBER = [245, 130, 32];
  function lerp(a, b, t) { return a + (b - a) * t; }
  function mixc(c1, c2, t) { return [Math.round(lerp(c1[0], c2[0], t)), Math.round(lerp(c1[1], c2[1], t)), Math.round(lerp(c1[2], c2[2], t))]; }
  function rgba(c, a) { return "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + a + ")"; }
  function setupAnalysers() {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === "suspended") audioCtx.resume();
      if (!micAnalyser && micStream) { var ms = audioCtx.createMediaStreamSource(micStream); micAnalyser = audioCtx.createAnalyser(); micAnalyser.fftSize = 256; micAnalyser.smoothingTimeConstant = 0.7; micFreq = new Uint8Array(micAnalyser.frequencyBinCount); ms.connect(micAnalyser); }
      if (!remoteAnalyser && elAudio && elAudio.srcObject) { var rs = audioCtx.createMediaStreamSource(elAudio.srcObject); remoteAnalyser = audioCtx.createAnalyser(); remoteAnalyser.fftSize = 256; remoteAnalyser.smoothingTimeConstant = 0.7; remoteFreq = new Uint8Array(remoteAnalyser.frequencyBinCount); rs.connect(remoteAnalyser); }
    } catch (e) { /* audio graph best-effort */ }
    if (!orbRAF) orbRAF = requestAnimationFrame(drawOrb);
  }
  function avgLevel(an, buf) { if (!an || !buf) return 0; an.getByteFrequencyData(buf); var s = 0; for (var i = 0; i < buf.length; i++) s += buf[i]; return (s / buf.length) / 255; }
  function drawOrb(now) {
    orbRAF = requestAnimationFrame(drawOrb);
    var ctx = orbCtx, c = orbCanvas; if (!ctx || !c) return;
    var W = c.width, H = c.height, cx = W / 2, cy = H / 2, base = Math.min(W, H) * 0.30;
    var t = (now - orbT0) / 1000;
    ctx.clearRect(0, 0, W, H);
    micLevelSm = lerp(micLevelSm, avgLevel(micAnalyser, micFreq), 0.25);
    remoteLevelSm = lerp(remoteLevelSm, avgLevel(remoteAnalyser, remoteFreq), 0.25);
    var energy = 0, tint = 0, activeFreq = null;
    if (remoteLevelSm > 0.02 && remoteLevelSm >= micLevelSm) { energy = Math.min(1, remoteLevelSm * 2.6); tint = 0.15; activeFreq = remoteFreq; }
    else if (micLevelSm > 0.02) { energy = Math.min(1, micLevelSm * 2.4); tint = 0.85; activeFreq = micFreq; }
    else { energy = 0.12 + 0.10 * (0.5 + 0.5 * Math.sin(t * 1.4)); tint = 0; }
    var col = mixc(CYAN, AMBER, tint);
    var r = base * (1 + energy * 0.28);
    var glow = ctx.createRadialGradient(cx, cy, r * 0.2, cx, cy, r * 2.0);
    glow.addColorStop(0, rgba(col, 0.30 + energy * 0.30)); glow.addColorStop(0.5, rgba(col, 0.10)); glow.addColorStop(1, rgba(col, 0));
    ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
    var rings = 4;
    for (var i = 0; i < rings; i++) { var f = i / (rings - 1); var rr = r * (0.55 + f * 0.85) * (1 + energy * 0.12 * (i + 1) / rings); ctx.beginPath(); ctx.arc(cx, cy, rr, 0, Math.PI * 2); ctx.lineWidth = Math.max(1, base * 0.012); ctx.strokeStyle = rgba(col, (0.5 - f * 0.32) * (0.6 + energy * 0.4)); ctx.stroke(); }
    var core = ctx.createRadialGradient(cx, cy, 0, cx, cy, r * 0.7);
    core.addColorStop(0, rgba(mixc(col, [255, 255, 255], 0.6), 0.95)); core.addColorStop(0.4, rgba(col, 0.55)); core.addColorStop(1, rgba(col, 0.05));
    ctx.beginPath(); ctx.arc(cx, cy, r * 0.7, 0, Math.PI * 2); ctx.fillStyle = core; ctx.fill();
    var bars = 96, waveR = r * 1.05; ctx.beginPath();
    for (var j = 0; j <= bars; j++) {
      var ang = (j / bars) * Math.PI * 2, amp;
      if (activeFreq) { var idx = Math.floor((j / bars) * activeFreq.length); amp = (activeFreq[idx] / 255) * base * 0.30; }
      else { amp = base * 0.05 * Math.sin(ang * 6 + t * 3) * (0.5 + energy); }
      var rr2 = waveR + amp, x = cx + Math.cos(ang) * rr2, y = cy + Math.sin(ang) * rr2;
      if (j === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath(); ctx.lineWidth = Math.max(1, base * 0.018); ctx.strokeStyle = rgba(col, 0.45 + energy * 0.4); ctx.stroke();
    if (elOrb) { var lbl = (remoteLevelSm > 0.03) ? "SPEAKING" : (micLevelSm > 0.03 ? "LISTENING" : "LIVE"); if (elOrb.textContent !== lbl) elOrb.textContent = lbl; }
  }
  function stopOrb() {
    if (orbRAF) { cancelAnimationFrame(orbRAF); orbRAF = null; }
    if (orbCtx && orbCanvas) orbCtx.clearRect(0, 0, orbCanvas.width, orbCanvas.height);
  }

  // ---- Recents drawer --------------------------------------------------------
  function openDrawer() {
    if (elDrawer) elDrawer.hidden = false;
    if (elScrim) elScrim.hidden = false;
    // let display apply, then slide in via the .open class the CSS expects
    requestAnimationFrame(function () {
      if (elDrawer) elDrawer.classList.add("open");
      if (elScrim) elScrim.classList.add("open");
    });
    loadRecents();
  }
  function closeDrawer() {
    if (elDrawer) elDrawer.classList.remove("open");
    if (elScrim) elScrim.classList.remove("open");
    setTimeout(function () { if (elDrawer) elDrawer.hidden = true; if (elScrim) elScrim.hidden = true; }, 280);
  }

  async function loadRecents() {
    if (!elRecentsList) return;
    try {
      var r = await fetch("/api/jarvis-conversations");
      var data = await r.json();
      var list = (data && data.conversations) || [];
      elRecentsList.innerHTML = "";
      if (!list.length) { elRecentsList.innerHTML = '<div class="recents-empty" style="opacity:.6;padding:10px;">No conversations yet.</div>'; return; }
      list.forEach(function (c) {
        var row = document.createElement("div");
        row.className = "recents-item";
        row.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;cursor:pointer;border-radius:6px;";
        var title = document.createElement("span");
        title.textContent = c.title || "New chat";
        title.style.cssText = "flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
        title.addEventListener("click", function () { openConversation(c.id); });
        var del = document.createElement("button");
        del.textContent = "×";
        del.title = "Delete";
        del.style.cssText = "background:none;border:none;color:#8894a8;cursor:pointer;font-size:16px;";
        del.addEventListener("click", function (e) { e.stopPropagation(); deleteConversation(c.id); });
        row.appendChild(title); row.appendChild(del);
        elRecentsList.appendChild(row);
      });
    } catch (e) { /* leave list as-is */ }
  }

  async function openConversation(id) {
    try {
      var r = await fetch("/api/jarvis-conversation?id=" + encodeURIComponent(id));
      if (!r.ok) return;
      var conv = await r.json();
      conversationId = conv.id || id;
      // Show the past transcript.
      if (elTranscript) elTranscript.innerHTML = "";
      adaLineEl = null; adaText = ""; lastUserText = "";
      (conv.messages || []).forEach(function (m) {
        addLine(m.role === "assistant" ? "ada" : "you", m.content);
      });
      // Seed it as context so a live session can continue where it left off.
      seedMessages = (conv.messages || []).slice(-12);
      if (connected) sendSeed();  // if already live, seed now
      closeDrawer();
    } catch (e) { /* ignore */ }
  }

  async function deleteConversation(id) {
    try { await fetch("/api/jarvis-conversation?id=" + encodeURIComponent(id), { method: "DELETE" }); } catch (e) {}
    if (conversationId === id) newChat();
    loadRecents();
  }

  function newChat() {
    conversationId = null; seedMessages = []; lastUserText = ""; adaText = ""; adaLineEl = null;
    if (elTranscript) elTranscript.innerHTML = "";
    closeDrawer();
  }

  // Seed prior turns as a single context item (added silently — no response).
  function sendSeed() {
    if (!dc || dc.readyState !== "open" || !seedMessages.length) return;
    var text = seedMessages.map(function (m) {
      return (m.role === "assistant" ? "ADA" : "User") + ": " + m.content;
    }).join("\n").slice(0, 4000);
    try {
      dc.send(JSON.stringify({
        type: "conversation.item.create",
        item: { type: "message", role: "user", content: [{ type: "input_text", text: "Context from our earlier conversation (do not reply to this directly, just use it as background):\n" + text }] }
      }));
    } catch (e) {}
    seedMessages = [];
  }

  // ---- Tool calls ------------------------------------------------------------
  // Reads the LIVE dashboard the user is viewing (its scope + time-window filters
  // and the current numbers), handled in the browser so it always matches the
  // screen. Returns a note when the dashboard isn't present (e.g. on /jarvis.html).
  async function buildDashboardView() {
    var scopeSel = document.getElementById("scopeFilter");
    var quarterSel = document.getElementById("quarterFilter");
    if (!scopeSel && !quarterSel) {
      return { note: "The dashboard isn't open on this screen, so there's no on-screen view to read — I can still pull the data directly with my other tools." };
    }
    var scopeVal = scopeSel ? (scopeSel.value || "") : "";
    var scopeLabel = ""; try { scopeLabel = scopeSel.options[scopeSel.selectedIndex].text; } catch (e) {}
    var qVal = quarterSel ? (quarterSel.value || "") : "";
    var qLabel = ""; try { qLabel = quarterSel.options[quarterSel.selectedIndex].text; } catch (e) {}
    var qs = [];
    if (scopeVal) qs.push("scope=" + encodeURIComponent(scopeVal));
    if (qVal && qVal.indexOf("|") !== -1) { var p = qVal.split("|"); qs.push("qstart=" + encodeURIComponent(p[0]) + "&qend=" + encodeURIComponent(p[1])); }
    var suffix = qs.length ? ("?" + qs.join("&")) : "";
    function get(path) { return fetch(path + suffix).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); }
    var out = await Promise.all([ get("/api/win-loss"), get("/api/renewals-by-bucket"), get("/api/forecast-by-category"), get("/api/pipeline-health") ]);
    return {
      view: { scope: scopeLabel || "org-wide", window: qLabel || "default" },
      winLoss: out[0], renewals: out[1], forecast: out[2], pipeline: out[3]
    };
  }

  // Run every tool call in a FINISHED response, submit each result, then ask
  // ADA to continue with a SINGLE response.create. This is handled on
  // response.done (not function_call_arguments.done) so we never send
  // response.create while a response is still active — doing that triggers the
  // API's "conversation_already_has_active_response" error (the old code also
  // fired on two events at once, running every tool twice).
  async function handleToolCalls(resp) {
    var out = (resp && Array.isArray(resp.output)) ? resp.output : [];
    var calls = out.filter(function (it) { return it && it.type === "function_call"; });
    if (!calls.length) return false;
    for (var i = 0; i < calls.length; i++) {
      var c = calls[i];
      var args = {}; try { args = c.arguments ? JSON.parse(c.arguments) : {}; } catch (e) {}
      var result;
      try {
        if (c.name === "current_dashboard_view") {
          result = await buildDashboardView();
        } else {
          var r = await fetch("/api/jarvis-tool", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: c.name, args: args }) });
          var data = await r.json();
          result = (data && data.result !== undefined) ? data.result : data;
        }
      } catch (e) { result = { error: "tool call failed" }; }
      try { dc.send(JSON.stringify({ type: "conversation.item.create", item: { type: "function_call_output", call_id: c.call_id, output: JSON.stringify(result).slice(0, 8000) } })); } catch (e) {}
    }
    try { dc.send(JSON.stringify({ type: "response.create" })); } catch (e) {}
    return true;
  }

  // ---- Persist a completed exchange -----------------------------------------
  async function persistTurn() {
    var u = lastUserText, a = adaText;
    if (!u && !a) return;
    try {
      var r = await fetch("/api/jarvis-remember", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ conversationId: conversationId || "", userText: u, adaText: a }) });
      var data = await r.json();
      if (data && data.ok && data.id) { conversationId = data.id; loadRecents(); }
    } catch (e) {}
  }

  function handleEvent(evt) {
    var type = evt && evt.type ? evt.type : "";
    if (!type) return;

    if (/audio_transcript\.delta$/.test(type)) { appendAda(evt.delta || ""); return; }
    if (/audio_transcript\.done$/.test(type)) { if (evt.transcript) { if (!adaLineEl) adaLineEl = addLine("ada", ""); adaText = evt.transcript; if (adaLineEl) adaLineEl.textContent = adaText; } return; }
    // Your turn was captured (audio committed) — drop a placeholder line NOW so it
    // sits ABOVE ADA's reply; Whisper's transcript arrives a moment later.
    if (type === "input_audio_buffer.committed") {
      if (evt.item_id && !userLineById[evt.item_id]) userLineById[evt.item_id] = addLine("you", "…");
      return;
    }
    if (type === "conversation.item.input_audio_transcription.completed") {
      lastUserText = evt.transcript || "";
      if (evt.item_id && userLineById[evt.item_id]) { userLineById[evt.item_id].textContent = lastUserText; delete userLineById[evt.item_id]; }
      else addLine("you", lastUserText);
      return;
    }
    if (type === "response.done") {
      // If ADA asked for tools, run them now (response is finished) and let it
      // continue. Only ONE response.create is sent, from handleToolCalls.
      if (evt.response && Array.isArray(evt.response.output) &&
          evt.response.output.some(function (it) { return it && it.type === "function_call"; })) {
        handleToolCalls(evt.response);
        return;
      }
      // Fallback: if we never got streaming transcript, pull it from the final response.
      if ((!adaText || !adaText.trim()) && evt.response && Array.isArray(evt.response.output)) {
        var tt = "";
        evt.response.output.forEach(function (it) {
          if (it && Array.isArray(it.content)) it.content.forEach(function (c) { if (c && (c.transcript || c.text)) tt += (c.transcript || c.text); });
        });
        if (tt.trim()) { if (!adaLineEl) adaLineEl = addLine("ada", ""); adaText = tt; if (adaLineEl) adaLineEl.textContent = adaText; }
      }
      // A spoken answer just finished (tool-only responses carry no transcript).
      if (adaText && adaText.trim()) { persistTurn(); }
      adaText = ""; adaLineEl = null;
      return;
    }
    if (type === "error") { console.error("realtime error:", evt); setState("Model error — see console.", "err"); return; }
    // console.debug("rt", type, evt);
  }

  // ---- Connect / disconnect --------------------------------------------------
  async function connect() {
    if (connected || connecting) return;
    connecting = true; elConnect.disabled = true;
    setState("Requesting microphone…", null);
    try { micStream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch (e) { setState("Microphone permission denied.", "err"); elConnect.disabled = false; connecting = false; return; }

    pc = new RTCPeerConnection();
    pc.ontrack = function (e) { elAudio.srcObject = e.streams[0]; setupAnalysers(); };
    micStream.getTracks().forEach(function (t) { pc.addTrack(t, micStream); });

    dc = pc.createDataChannel("oai-events");
    dc.onopen = function () { connected = true; connecting = false; elHangup.disabled = false; setState("Live — just start speaking.", "live"); setupAnalysers(); sendSeed(); };
    dc.onclose = function () { setState("Session ended.", null); };
    dc.onmessage = function (e) { try { handleEvent(JSON.parse(e.data)); } catch (err) {} };

    setState("Connecting to ADA…", null);
    try {
      var offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      var resp = await fetch("/api/realtime-session", { method: "POST", headers: { "Content-Type": "application/sdp" }, body: offer.sdp });
      if (!resp.ok) {
        var t = ""; try { t = JSON.stringify(await resp.json()); } catch (e) { t = await resp.text(); }
        console.error("realtime-session failed:", resp.status, t);
        setState("Couldn’t start (" + resp.status + "). See console.", "err"); cleanup(); return;
      }
      var answer = await resp.text();
      await pc.setRemoteDescription({ type: "answer", sdp: answer });
    } catch (e) { console.error("connect error:", e); setState("Failed to connect — see console.", "err"); cleanup(); }
  }

  function cleanup() {
    connected = false; connecting = false;
    try { if (dc) dc.close(); } catch (e) {}
    try { if (pc) pc.close(); } catch (e) {}
    try { if (micStream) micStream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
    dc = null; pc = null; micStream = null;
    stopOrb(); micAnalyser = null; remoteAnalyser = null;
    if (elConnect) elConnect.disabled = false;
    if (elHangup) elHangup.disabled = true;
  }
  function hangup() { cleanup(); setState("Stopped. Press “Start talking”.", null); }

  // ---- Typed input -----------------------------------------------------------
  async function sendTyped(text) {
    text = (text || "").trim(); if (!text) return;
    if (!connected) { await connect(); /* wait briefly for channel */ await new Promise(function (r) { setTimeout(r, 400); }); }
    if (!dc || dc.readyState !== "open") { setState("Not connected yet — try again in a moment.", null); return; }
    lastUserText = text; addLine("you", text);
    try {
      dc.send(JSON.stringify({ type: "conversation.item.create", item: { type: "message", role: "user", content: [{ type: "input_text", text: text }] } }));
      dc.send(JSON.stringify({ type: "response.create" }));
    } catch (e) {}
  }

  // ---- Wire up UI ------------------------------------------------------------
  if (elConnect) elConnect.addEventListener("click", connect);
  if (elHangup) elHangup.addEventListener("click", hangup);
  if (elForm) elForm.addEventListener("submit", function (e) { e.preventDefault(); var v = elInput.value; elInput.value = ""; sendTyped(v); });

  var elRecentsToggle = $("recents-toggle"), elRecentsClose = $("recents-close"), elNewChat = $("new-chat-btn");
  if (elRecentsToggle) elRecentsToggle.addEventListener("click", openDrawer);
  if (elRecentsClose) elRecentsClose.addEventListener("click", closeDrawer);
  if (elScrim) elScrim.addEventListener("click", closeDrawer);
  if (elNewChat) elNewChat.addEventListener("click", newChat);
  window.addEventListener("beforeunload", cleanup);

  // Preload Recents so the drawer is ready.
  loadRecents();
})();
