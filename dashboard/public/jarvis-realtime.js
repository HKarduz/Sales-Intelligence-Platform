/* A.D.A. Realtime voice client (experimental).
 * WebRTC "unified interface": mic + model audio stream directly with OpenAI;
 * the SDP offer is relayed through our own /api/realtime-session (so the browser
 * never holds a key). Tool calls the model makes are executed via /api/jarvis-tool
 * (same dispatch as classic ADA, incl. the Letter AI advisory-only guard).
 *
 * This page is fully separate from classic ADA (jarvis.js) — nothing here affects it.
 */
(function () {
  "use strict";

  var pc = null;
  var dc = null;
  var micStream = null;
  var connected = false;

  var elConnect = document.getElementById("rt-connect");
  var elDisconnect = document.getElementById("rt-disconnect");
  var elStatus = document.getElementById("rt-status");
  var elDot = document.getElementById("rt-dot");
  var elOrbStatus = document.getElementById("orb-status");
  var elTranscript = document.getElementById("transcript");
  var elAudio = document.getElementById("rt-audio");

  function setStatus(text, state) {
    if (elStatus) elStatus.textContent = text;
    if (elDot) elDot.className = "rt-dot" + (state ? " " + state : "");
    if (elOrbStatus) elOrbStatus.textContent = (state === "live") ? "LISTENING" : (state === "err" ? "ERROR" : "OFFLINE");
  }

  function addLine(who, text) {
    if (!elTranscript || !text) return;
    var div = document.createElement("div");
    div.className = "line " + (who === "you" ? "line-user" : "line-ada");
    div.textContent = (who === "you" ? "You: " : "ADA: ") + text;
    elTranscript.appendChild(div);
    elTranscript.scrollTop = elTranscript.scrollHeight;
    return div;
  }

  // Live-updating assistant line while audio transcript streams in.
  var assistantLine = null;
  var assistantText = "";
  function appendAssistant(delta) {
    if (!delta) return;
    assistantText += delta;
    if (!assistantLine) assistantLine = addLine("ada", "");
    if (assistantLine) { assistantLine.textContent = "ADA: " + assistantText; elTranscript.scrollTop = elTranscript.scrollHeight; }
  }
  function finalizeAssistant(full) {
    if (assistantLine && full) assistantLine.textContent = "ADA: " + full;
    assistantLine = null; assistantText = "";
  }

  // ---- Tool calls over the data channel -------------------------------------
  async function runTool(name, args, callId) {
    var result;
    try {
      var r = await fetch("/api/jarvis-tool", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name, args: args || {} })
      });
      var data = await r.json();
      result = data && data.result !== undefined ? data.result : data;
    } catch (e) {
      result = { error: "tool call failed: " + (e && e.message ? e.message : e) };
    }
    // Return the output to the model, then ask it to continue.
    try {
      dc.send(JSON.stringify({
        type: "conversation.item.create",
        item: { type: "function_call_output", call_id: callId, output: JSON.stringify(result).slice(0, 8000) }
      }));
      dc.send(JSON.stringify({ type: "response.create" }));
    } catch (e) { /* channel may have closed */ }
  }

  function handleEvent(evt) {
    var type = evt && evt.type ? evt.type : "";
    if (!type) return;

    // Function call finished streaming its arguments -> execute it.
    if (type === "response.function_call_arguments.done") {
      var args = {};
      try { args = evt.arguments ? JSON.parse(evt.arguments) : {}; } catch (e) { args = {}; }
      addLine("ada", "…(looking that up: " + (evt.name || "tool") + ")");
      runTool(evt.name, args, evt.call_id);
      return;
    }
    // Some versions deliver the call inside a completed output item.
    if (type === "response.output_item.done" && evt.item && evt.item.type === "function_call") {
      var a2 = {};
      try { a2 = evt.item.arguments ? JSON.parse(evt.item.arguments) : {}; } catch (e) { a2 = {}; }
      addLine("ada", "…(looking that up: " + (evt.item.name || "tool") + ")");
      runTool(evt.item.name, a2, evt.item.call_id);
      return;
    }

    // Assistant spoken-transcript streaming (name varies across versions).
    if (/audio_transcript\.delta$/.test(type)) { appendAssistant(evt.delta || ""); return; }
    if (/audio_transcript\.done$/.test(type)) { finalizeAssistant(evt.transcript || ""); return; }

    // Your speech, transcribed (only if input transcription is enabled server-side).
    if (type === "conversation.item.input_audio_transcription.completed") { addLine("you", evt.transcript || ""); return; }

    if (type === "error") {
      console.error("realtime error event:", evt);
      setStatus("Model error — see console.", "err");
      return;
    }
    // Uncomment for debugging any other events:
    // console.debug("rt event:", type, evt);
  }

  // ---- Connect / disconnect --------------------------------------------------
  async function connect() {
    if (connected) return;
    elConnect.disabled = true;
    setStatus("Requesting microphone…", null);
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      setStatus("Microphone permission denied.", "err");
      elConnect.disabled = false;
      return;
    }

    pc = new RTCPeerConnection();
    pc.ontrack = function (e) { elAudio.srcObject = e.streams[0]; };
    pc.oniceconnectionstatechange = function () {
      if (pc && (pc.iceConnectionState === "failed" || pc.iceConnectionState === "disconnected")) {
        setStatus("Connection lost.", "err");
      }
    };
    micStream.getTracks().forEach(function (t) { pc.addTrack(t, micStream); });

    dc = pc.createDataChannel("oai-events");
    dc.onopen = function () {
      connected = true;
      elDisconnect.disabled = false;
      setStatus("Live — just start speaking.", "live");
    };
    dc.onclose = function () { setStatus("Session ended.", null); };
    dc.onmessage = function (e) {
      try { handleEvent(JSON.parse(e.data)); } catch (err) { /* ignore non-JSON */ }
    };

    setStatus("Connecting to ADA…", null);
    try {
      var offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      var resp = await fetch("/api/realtime-session", {
        method: "POST",
        headers: { "Content-Type": "application/sdp" },
        body: offer.sdp
      });
      if (!resp.ok) {
        var errTxt = "";
        try { errTxt = JSON.stringify(await resp.json()); } catch (e) { errTxt = await resp.text(); }
        console.error("realtime-session failed:", resp.status, errTxt);
        setStatus("Couldn’t start session (" + resp.status + "). See console.", "err");
        cleanup();
        return;
      }
      var answerSdp = await resp.text();
      await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });
    } catch (e) {
      console.error("connect error:", e);
      setStatus("Failed to connect — see console.", "err");
      cleanup();
    }
  }

  function cleanup() {
    connected = false;
    try { if (dc) dc.close(); } catch (e) {}
    try { if (pc) pc.close(); } catch (e) {}
    try { if (micStream) micStream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
    dc = null; pc = null; micStream = null;
    elConnect.disabled = false;
    elDisconnect.disabled = true;
  }

  function disconnect() {
    cleanup();
    setStatus("Stopped. Press “Start talking” to reconnect.", null);
  }

  if (elConnect) elConnect.addEventListener("click", connect);
  if (elDisconnect) elDisconnect.addEventListener("click", disconnect);
  window.addEventListener("beforeunload", cleanup);
})();
