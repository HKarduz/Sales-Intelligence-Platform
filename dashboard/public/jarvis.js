/* ===========================================================
   J.A.R.V.I.S. — front-end behaviour
   - reactive voice orb (canvas + requestAnimationFrame)
       IDLE      : slow cyan breathing pulse
       LISTENING : reacts to mic amplitude (Web Audio API), amber tint
       SPEAKING  : rhythmic ring expansion keyed to TTS start/end
   - voice in (SpeechRecognition) + voice out (speechSynthesis)
   - chat -> POST /api/jarvis-chat (server is now a tool-calling agent;
     it queries live Salesforce data itself, so no context blob is sent)
   Isolated: only touches the jarvis.html DOM. Never throws.
   =========================================================== */

(function () {
  'use strict';

  // ---------- small helpers ----------
  function $(id) { return document.getElementById(id); }

  // ---------- conversation memory (persisted to localStorage) ----------
  let conversation = []; // [{ role:'user'|'assistant', content }]
  const CHAT_KEY = 'jarvisChat';

  // ---------- multi-conversation ("Recents") ----------
  // The server is the source of truth for saved conversations. null means a
  // FRESH/unsaved chat; the server assigns an id on the first persisted turn.
  let currentConversationId = null;

  // ---------- conversation mode ----------
  // Tracks whether the last message the user sent originated from VOICE (mic /
  // wake word / follow-up window) vs typed input. When a VOICE turn's reply
  // finishes speaking naturally, we briefly re-open the mic for a hands-free
  // follow-up (see window.__adaFollowupListen / speak opts.thenListen).
  let lastInputWasVoice = false;

  function persistConversation() {
    try {
      localStorage.setItem(CHAT_KEY, JSON.stringify(conversation.slice(-40)));
    } catch (e) { /* storage unavailable — ignore */ }
  }

  // ===========================================================
  //  ORB — canvas voice visualizer
  // ===========================================================
  // States: 'idle' | 'listening' | 'speaking'
  const orb = {
    canvas: null,
    ctx: null,
    state: 'idle',
    raf: null,
    t0: 0,
    // Web Audio (listening)
    audioCtx: null,
    analyser: null,
    micStream: null,
    freqData: null,
    micLevel: 0,        // smoothed 0..1 amplitude from analyser
    // speaking pulse
    speakStart: 0,
    // boot-up spin-up ramp
    bootStart: 0,
  };

  const CYAN = [200, 230, 237];
  const AMBER = [245, 130, 32];

  function lerp(a, b, t) { return a + (b - a) * t; }
  function mix(c1, c2, t) {
    return [Math.round(lerp(c1[0], c2[0], t)),
            Math.round(lerp(c1[1], c2[1], t)),
            Math.round(lerp(c1[2], c2[2], t))];
  }
  function rgba(c, a) { return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; }

  function setOrbState(state) {
    orb.state = state;
    if (state === 'speaking') orb.speakStart = performance.now();
    if (state === 'bootup') orb.bootStart = performance.now();
    const lbl = $('orb-status');
    if (lbl) {
      // During boot the status line is driven by the boot sequence, so
      // don't stomp it with the raw state name.
      if (state !== 'bootup') lbl.textContent = state.toUpperCase();
      lbl.classList.toggle('listening', state === 'listening');
      lbl.classList.toggle('speaking', state === 'speaking');
    }
  }

  function drawOrb(now) {
    const ctx = orb.ctx;
    const c = orb.canvas;
    if (!ctx || !c) return;
    const W = c.width, H = c.height;
    const cx = W / 2, cy = H / 2;
    const base = Math.min(W, H) * 0.30; // base radius
    const t = (now - orb.t0) / 1000;

    ctx.clearRect(0, 0, W, H);

    // ----- compute an "energy" 0..1 and a color tint per state -----
    let energy = 0;
    let tint = 0; // 0 = cyan, 1 = amber
    let spin = 0; // extra ring rotation (radians) — used during boot-up

    if (orb.state === 'bootup') {
      // ~1.2s spin-up: energy ramps quickly to a peak then settles, with
      // the rings sweeping a fast rotation that decelerates. Purely visual.
      const DUR = 1.2;
      const s = Math.min(1, (now - orb.bootStart) / 1000 / DUR);
      // ease-out ramp with a slight overshoot at the peak
      const ramp = Math.sin(s * Math.PI * 0.5);
      const overshoot = 0.25 * Math.sin(s * Math.PI) * (1 - s);
      energy = Math.min(1, ramp * 0.9 + overshoot);
      // fast initial sweep that decelerates toward rest
      spin = (1 - (1 - s) * (1 - s)) * Math.PI * 3.0;
      tint = 0.10 * (1 - s); // a brief warm flicker that cools to cyan
    } else if (orb.state === 'listening') {
      // Pull live amplitude from the analyser.
      let level = 0;
      if (orb.analyser && orb.freqData) {
        orb.analyser.getByteFrequencyData(orb.freqData);
        let sum = 0;
        for (let i = 0; i < orb.freqData.length; i++) sum += orb.freqData[i];
        level = (sum / orb.freqData.length) / 255; // 0..1
      }
      // smooth so it doesn't jitter
      orb.micLevel = lerp(orb.micLevel, level, 0.25);
      energy = Math.min(1, orb.micLevel * 2.4);
      tint = 0.85;
    } else if (orb.state === 'speaking') {
      // Lively timed pulse (speechSynthesis exposes no amplitude).
      const s = (now - orb.speakStart) / 1000;
      const pulse = 0.5 + 0.5 * Math.sin(s * 9.0);
      const pulse2 = 0.5 + 0.5 * Math.sin(s * 5.3 + 1.1);
      energy = 0.35 + 0.5 * (pulse * 0.65 + pulse2 * 0.35);
      tint = 0.15;
    } else {
      // idle: gentle breathing
      energy = 0.12 + 0.10 * (0.5 + 0.5 * Math.sin(t * 1.4));
      tint = 0;
    }

    const col = mix(CYAN, AMBER, tint);
    const r = base * (1 + energy * 0.28);

    // ----- outer glow -----
    const glow = ctx.createRadialGradient(cx, cy, r * 0.2, cx, cy, r * 2.0);
    glow.addColorStop(0, rgba(col, 0.30 + energy * 0.30));
    glow.addColorStop(0.5, rgba(col, 0.10));
    glow.addColorStop(1, rgba(col, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    // ----- concentric rings -----
    const rings = 4;
    for (let i = 0; i < rings; i++) {
      const f = i / (rings - 1);
      const rr = r * (0.55 + f * 0.85) * (1 + energy * 0.12 * (i + 1) / rings);
      ctx.beginPath();
      ctx.arc(cx, cy, rr, 0, Math.PI * 2);
      ctx.lineWidth = Math.max(1, base * 0.012);
      ctx.strokeStyle = rgba(col, (0.5 - f * 0.32) * (0.6 + energy * 0.4));
      ctx.stroke();
    }

    // ----- core disc -----
    const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, r * 0.7);
    core.addColorStop(0, rgba(mix(col, [255, 255, 255], 0.6), 0.95));
    core.addColorStop(0.4, rgba(col, 0.55));
    core.addColorStop(1, rgba(col, 0.05));
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.7, 0, Math.PI * 2);
    ctx.fillStyle = core;
    ctx.fill();

    // ----- waveform ring (most expressive while listening) -----
    const bars = 96;
    const waveR = r * 1.05;
    ctx.beginPath();
    for (let i = 0; i <= bars; i++) {
      const ang = (i / bars) * Math.PI * 2 + spin;
      let amp;
      if (orb.state === 'listening' && orb.freqData) {
        const idx = Math.floor((i / bars) * orb.freqData.length);
        amp = (orb.freqData[idx] / 255) * base * 0.30;
      } else {
        amp = base * 0.05 * Math.sin(ang * 6 + t * 3) * (0.5 + energy);
      }
      const rr = waveR + amp;
      const x = cx + Math.cos(ang) * rr;
      const y = cy + Math.sin(ang) * rr;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.lineWidth = Math.max(1, base * 0.018);
    ctx.strokeStyle = rgba(col, 0.45 + energy * 0.4);
    ctx.stroke();

    orb.raf = requestAnimationFrame(drawOrb);
  }

  function initOrb() {
    orb.canvas = $('jarvis-orb');
    if (!orb.canvas) return;
    orb.ctx = orb.canvas.getContext('2d');
    orb.t0 = performance.now();
    setOrbState('idle');
    orb.raf = requestAnimationFrame(drawOrb);

    // Clicking the orb starts listening (nice touch).
    orb.canvas.addEventListener('click', function () {
      const micBtn = $('mic-btn');
      if (micBtn) micBtn.click();
    });
  }

  // ----- Web Audio: attach/detach analyser to the mic stream -----
  async function startMicAnalysis() {
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
      orb.micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      orb.audioCtx = new AC();
      const src = orb.audioCtx.createMediaStreamSource(orb.micStream);
      orb.analyser = orb.audioCtx.createAnalyser();
      orb.analyser.fftSize = 256;
      orb.analyser.smoothingTimeConstant = 0.7;
      orb.freqData = new Uint8Array(orb.analyser.frequencyBinCount);
      src.connect(orb.analyser);
      // analyser is NOT connected to destination — no audio feedback.
    } catch (e) {
      // mic blocked / unavailable — orb still animates with timed motion
    }
  }

  function stopMicAnalysis() {
    try { if (orb.micStream) orb.micStream.getTracks().forEach(function (tr) { tr.stop(); }); } catch (e) {}
    try { if (orb.audioCtx) orb.audioCtx.close(); } catch (e) {}
    orb.micStream = null;
    orb.audioCtx = null;
    orb.analyser = null;
    orb.freqData = null;
    orb.micLevel = 0;
  }

  // ===========================================================
  //  VOICE OUT — speechSynthesis (British male preferred)
  // ===========================================================
  let chosenVoice = null;
  function pickVoice() {
    if (!('speechSynthesis' in window)) return;
    const voices = window.speechSynthesis.getVoices() || [];
    if (voices.length === 0) return;

    const gb = voices.filter(function (v) { return /^en-GB/i.test(v.lang || ''); });
    const maleHints = /(male|george|daniel|uk english male|arthur|oliver|ryan)/i;

    chosenVoice =
      gb.find(function (v) { return maleHints.test(v.name || ''); }) ||
      gb[0] ||
      voices.find(function (v) { return /^en/i.test(v.lang || ''); }) ||
      voices[0] ||
      null;
  }
  if ('speechSynthesis' in window) {
    pickVoice();
    window.speechSynthesis.onvoiceschanged = pickVoice;
  }

  // Tracks an in-flight OpenAI-TTS audio element so barge-in can stop it.
  let currentAudio = null;
  // Tracks the in-flight browser-voice utterance so an intentional stop can be
  // flagged as cancelled (prevents the conversation-mode follow-up from firing).
  let currentUtterance = null;

  // Stop whatever ADA is currently saying (browser voice or OpenAI audio).
  // IMPORTANT: detach the audio handlers BEFORE clearing the src, otherwise
  // clearing it fires the element's 'error' event, which would trigger the
  // browser-voice fallback and re-speak the line. We mark it cancelled so an
  // intentional stop is never mistaken for a real TTS failure.
  function stopSpeaking() {
    // Flag the active browser utterance as cancelled BEFORE cancel() so its
    // onend handler can tell an intentional stop from a natural end.
    if (currentUtterance) { try { currentUtterance._cancelled = true; } catch (e) {} currentUtterance = null; }
    try { window.speechSynthesis.cancel(); } catch (e) {}
    if (currentAudio) {
      try {
        currentAudio._cancelled = true;
        currentAudio.onerror = null;
        currentAudio.onended = null;
        currentAudio.onplay = null;
        currentAudio.pause();
        currentAudio.removeAttribute('src');
        currentAudio.load();
      } catch (e) {}
      currentAudio = null;
    }
    if (orb.state === 'speaking') setOrbState('idle');
  }

  // Fires the hands-free follow-up window after a natural end-of-speech, but
  // only if the setupServerSTT hook is present and opts asked for it. Guarded.
  function maybeFollowupListen(opts) {
    try {
      if (opts && opts.thenListen && typeof window.__adaFollowupListen === 'function') {
        window.__adaFollowupListen();
      }
    } catch (e) { /* never throw */ }
  }

  // Browser-voice fallback (used when OpenAI TTS is unavailable).
  // opts.thenListen: open a follow-up mic window on NATURAL end only.
  function speakBrowser(text, opts) {
    if (!('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      if (!chosenVoice) pickVoice();
      if (chosenVoice) { u.voice = chosenVoice; u.lang = chosenVoice.lang; }
      else { u.lang = 'en-GB'; }
      u.rate = 1.0;
      u.pitch = 0.95;
      // Mark cancellation so an interrupted utterance never triggers follow-up.
      u._cancelled = false;
      currentUtterance = u;
      u.onstart = function () { if (orb.state !== 'listening') setOrbState('speaking'); };
      u.onend = function () {
        if (orb.state === 'speaking') setOrbState('idle');
        if (currentUtterance === u) currentUtterance = null;
        // Natural end only: stopSpeaking() marks _cancelled before cancel().
        if (!u._cancelled) maybeFollowupListen(opts);
      };
      u.onerror = function () { if (orb.state === 'speaking') setOrbState('idle'); };
      window.speechSynthesis.speak(u);
    } catch (e) { /* never throw */ }
  }

  // Is the OpenAI ("AI") voice selected? Defaults on; falls back to browser.
  function aiVoiceOn() {
    const t = $('aivoice-toggle');
    return t ? t.checked : true;
  }

  // Primary voice-out. When "AI voice" is on, STREAM OpenAI TTS (gpt-4o-mini-tts)
  // through a GET <audio> source so playback starts as bytes arrive (low latency),
  // falling back to the browser voice on any failure. When off, use the browser
  // voice directly (instant, no network).
  // opts.thenListen: when true, open a hands-free follow-up mic window once the
  // utterance ends NATURALLY (never on an intentional stop / interruption).
  function speak(text, opts) {
    const toggle = $('speak-toggle');
    if (!toggle || !toggle.checked) return;
    if (!text) return;
    stopSpeaking();
    if (!aiVoiceOn()) { speakBrowser(text, opts); return; }
    try {
      const audio = new Audio('/api/jarvis-tts?text=' + encodeURIComponent(text));
      currentAudio = audio;
      const done = function () {
        if (orb.state === 'speaking') setOrbState('idle');
        if (currentAudio === audio) currentAudio = null;
      };
      audio.onplay = function () { if (orb.state !== 'listening') setOrbState('speaking'); };
      audio.onended = function () {
        done();
        // Natural end only. stopSpeaking() detaches onended (and sets _cancelled),
        // so an intentional stop never reaches here.
        if (!audio._cancelled) maybeFollowupListen(opts);
      };
      audio.onerror = function () {
        if (audio._cancelled) return;        // we stopped it on purpose — do NOT fall back
        done(); speakBrowser(text, opts);    // real server error -> browser voice (carry opts)
      };
      audio.play().catch(function () { done(); speakBrowser(text, opts); });
    } catch (e) {
      speakBrowser(text, opts);
    }
  }

  // ===========================================================
  //  TRANSCRIPT
  // ===========================================================
  function addMessage(who, text) {
    const t = $('transcript');
    const div = document.createElement('div');
    div.className = 'msg ' + (who === 'user' ? 'user' : 'jarvis');
    const label = document.createElement('span');
    label.className = 'who';
    label.textContent = who === 'user' ? 'YOU' : 'A.D.A.';
    const body = document.createElement('span');
    body.textContent = text;
    div.appendChild(label);
    div.appendChild(body);
    t.appendChild(div);
    t.scrollTop = t.scrollHeight;
    return div;
  }

  // Short, varied "working" acknowledgements spoken/shown while a query
  // is in flight. EPHEMERAL: the thinking node is always removed before
  // the real reply is rendered and is NEVER pushed into `conversation`
  // or localStorage.
  const WORKING_LINES = [
    'One moment…',
    'On it…',
    'Checking the pipeline…',
    'Let me look…',
    'Right away…',
    'Pulling that up…'
  ];

  // Returns the chosen ack text so the caller can optionally speak it.
  function addThinking() {
    const t = $('transcript');
    const line = WORKING_LINES[Math.floor(Math.random() * WORKING_LINES.length)];
    const div = document.createElement('div');
    div.className = 'msg jarvis thinking';
    const label = document.createElement('span');
    label.className = 'who';
    label.textContent = 'A.D.A.';
    const body = document.createElement('span');
    // Keep the animated dots affordance: strip a trailing ellipsis so the
    // CSS .dots animation supplies the moving dots.
    body.className = 'dots';
    body.textContent = line.replace(/…+$/, '');
    div.appendChild(label);
    div.appendChild(body);
    t.appendChild(div);
    t.scrollTop = t.scrollHeight;
    div._ackLine = line;
    return div;
  }

  // ===========================================================
  //  CHAT
  // ===========================================================
  let sending = false;
  async function sendMessage(message) {
    const text = (message || '').trim();
    if (!text || sending) return;
    sending = true;
    $('send-btn').disabled = true;

    addMessage('user', text);
    conversation.push({ role: 'user', content: text });
    persistConversation();
    $('chat-input').value = '';
    const thinkingEl = addThinking();
    // Speak the short ack (if Speak is on). speak() cancels any prior
    // utterance, and the final reply's speak() will cancel this one in
    // turn, so the ack never overlaps the answer.
    if (thinkingEl && thinkingEl._ackLine) speak(thinkingEl._ackLine);

    let reply = "My apologies, sir — I couldn't reach my reasoning core.";
    // Remember whether this was a brand-new (unsaved) chat so we can refresh
    // Recents once the server assigns it an id.
    const wasNewConversation = !currentConversationId;
    try {
      const r = await fetch('/api/jarvis-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // history = prior turns (last 10), excluding the just-added current
        // message; conversationId tells the server which saved conversation to
        // load context from / append to (null/absent = new chat).
        body: JSON.stringify({
          message: text,
          history: conversation.slice(0, -1).slice(-10),
          conversationId: currentConversationId || undefined
        })
      });
      if (r.ok) {
        const data = await r.json();
        if (data && data.reply) reply = data.reply;
        // Track the active conversation the server persisted this turn into.
        if (data && data.conversationId) {
          const becameSaved = wasNewConversation || data.conversationId !== currentConversationId;
          currentConversationId = data.conversationId;
          // A new conversation just appeared (or title may have changed) ->
          // refresh the Recents list so it shows at the top. Best-effort.
          if (becameSaved) loadRecents();
        }
      } else if (r.status === 401) {
        reply = "I'm afraid your session has expired, sir — please log in again.";
      }
    } catch (e) {
      /* keep fallback reply */
    }

    if (thinkingEl && thinkingEl.parentNode) thinkingEl.parentNode.removeChild(thinkingEl);
    addMessage('jarvis', reply);
    conversation.push({ role: 'assistant', content: reply });
    persistConversation();
    // If the user kicked off this turn BY VOICE, open a hands-free follow-up
    // window once this reply finishes speaking (conversation mode). Capture the
    // flag now, then reset it so a later typed turn can't accidentally inherit it.
    const followUp = lastInputWasVoice;
    lastInputWasVoice = false;
    speak(reply, { thenListen: followUp });

    sending = false;
    $('send-btn').disabled = false;
    $('chat-input').focus();
  }

  // ===========================================================
  //  VOICE IN — SpeechRecognition
  // ===========================================================
  // Choose the voice-in path: OpenAI transcription (gpt-4o-transcribe) when the
  // browser can record audio, otherwise the built-in Web Speech API fallback.
  function setupRecognition() {
    const micBtn = $('mic-btn');
    if (!micBtn) return;
    const canRecord = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
    if (canRecord) setupServerSTT(micBtn);
    else setupBrowserSTT(micBtn);
  }

  // PRIMARY: record the mic, POST the clip to /api/jarvis-transcribe, then send
  // the returned text. Click to start, click again to stop. Falls back to the
  // browser voice if recording can't start.
  function setupServerSTT(micBtn) {
    let recording = false;
    let mediaRecorder = null;
    let chunks = [];
    let recMime = 'audio/webm';

    // --- end-of-speech detection (auto-stop when you finish talking) ---
    // Reuses the orb's mic analyser (no extra audio plumbing). When you've been
    // quiet for ~1.3s after actually speaking, recording auto-stops + transcribes.
    let vadRAF = null;
    let speechDetected = false;
    let lastLoudTs = 0;
    let recStartTs = 0;
    const SILENCE_MS = 1300;     // trailing silence before auto-stop
    const MAX_REC_MS = 20000;    // hard cap on a single utterance
    const SPEECH_LEVEL = 0.06;   // amplitude (0..1) that counts as real speech
    const SILENCE_LEVEL = 0.035; // at/below this is treated as silence

    // --- conversation mode (auto-listen follow-up window) ---
    // noSpeechMs > 0 means: if the user doesn't START talking within that window,
    // quietly discard this recording (no transcribe, no send, no loop). Manual
    // mic clicks / wake word use noSpeechMs = 0 (disabled — current behaviour).
    const AUTO_NO_SPEECH_MS = 3000;
    let noSpeechMs = 0;
    let discardThisRec = false;

    function monitorSilence() {
      if (!recording) { vadRAF = null; return; }
      const now = performance.now();
      let level = 0;
      if (orb.analyser && orb.freqData) {
        orb.analyser.getByteFrequencyData(orb.freqData);
        let sum = 0;
        for (let i = 0; i < orb.freqData.length; i++) sum += orb.freqData[i];
        level = (sum / orb.freqData.length) / 255;
      }
      if (level >= SILENCE_LEVEL) lastLoudTs = now;
      if (level >= SPEECH_LEVEL && (now - recStartTs) > 150) speechDetected = true;
      const silentFor = now - lastLoudTs;
      const elapsed = now - recStartTs;
      // Conversation mode: no speech started within the follow-up window ->
      // close quietly and DON'T transcribe/send/loop.
      if (noSpeechMs > 0 && !speechDetected && elapsed > noSpeechMs) {
        discardThisRec = true;
        stopRec();              // -> onStop sees discardThisRec and bails out
        return;
      }
      if ((speechDetected && silentFor > SILENCE_MS) || elapsed > MAX_REC_MS) {
        stopRec();              // -> onStop -> transcribe
        return;
      }
      vadRAF = requestAnimationFrame(monitorSilence);
    }

    // Transient "Transcribing…" indicator (removed before the reply renders).
    function showTranscribing() {
      const t = $('transcript');
      if (!t) return null;
      const div = document.createElement('div');
      div.className = 'msg jarvis thinking';
      const label = document.createElement('span');
      label.className = 'who';
      label.textContent = 'A.D.A.';
      const body = document.createElement('span');
      body.className = 'dots';
      body.textContent = 'Transcribing';
      div.appendChild(label);
      div.appendChild(body);
      t.appendChild(div);
      t.scrollTop = t.scrollHeight;
      return div;
    }

    async function startRec(recOpts) {
      // Conversation-mode follow-up: auto-close if no speech starts in time.
      noSpeechMs = (recOpts && recOpts.autoListen) ? AUTO_NO_SPEECH_MS : 0;
      discardThisRec = false;
      stopSpeaking();
      await startMicAnalysis();      // sets orb.micStream + analyser (orb visuals)
      if (!orb.micStream) { noSpeechMs = 0; return; } // mic blocked/unavailable
      setOrbState('listening');
      try {
        recMime = (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported('audio/webm')) ? 'audio/webm'
                : (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported('audio/mp4')) ? 'audio/mp4'
                : '';
        mediaRecorder = recMime ? new MediaRecorder(orb.micStream, { mimeType: recMime })
                                : new MediaRecorder(orb.micStream);
      } catch (e) {
        try { mediaRecorder = new MediaRecorder(orb.micStream); }
        catch (e2) { stopMicAnalysis(); if (orb.state === 'listening') setOrbState('idle'); return; }
      }
      if (!recMime && mediaRecorder.mimeType) recMime = mediaRecorder.mimeType;
      chunks = [];
      mediaRecorder.ondataavailable = function (ev) { if (ev.data && ev.data.size) chunks.push(ev.data); };
      mediaRecorder.onstop = onStop;
      try { mediaRecorder.start(); }
      catch (e) { stopMicAnalysis(); if (orb.state === 'listening') setOrbState('idle'); return; }
      recording = true;
      micBtn.classList.add('listening');
      // start watching for end-of-speech
      recStartTs = performance.now();
      lastLoudTs = recStartTs;
      speechDetected = false;
      vadRAF = requestAnimationFrame(monitorSilence);
    }

    function stopRec() {
      recording = false;
      if (vadRAF) { cancelAnimationFrame(vadRAF); vadRAF = null; }
      micBtn.classList.remove('listening');
      if (mediaRecorder) { try { mediaRecorder.stop(); } catch (e) {} }
      // Re-arm hands-free wake listening (no-op unless hands-free is on).
      if (window.__adaResumeWake) window.__adaResumeWake();
    }

    async function onStop() {
      stopMicAnalysis();
      if (orb.state === 'listening') setOrbState('idle');
      // Conversation mode silent-window: the follow-up opened but the user said
      // nothing. Discard quietly — no blob, no transcribe, no send, no loop.
      if (discardThisRec) {
        discardThisRec = false;
        noSpeechMs = 0;
        chunks = [];
        return;
      }
      noSpeechMs = 0;
      const type = (mediaRecorder && mediaRecorder.mimeType) || recMime || 'audio/webm';
      const blob = new Blob(chunks, { type: type });
      chunks = [];
      if (!blob.size) return;
      const note = showTranscribing();
      try {
        const r = await fetch('/api/jarvis-transcribe', {
          method: 'POST',
          headers: { 'Content-Type': type },
          body: blob
        });
        if (note && note.parentNode) note.parentNode.removeChild(note);
        if (r.ok) {
          const data = await r.json();
          const text = data && data.text ? String(data.text).trim() : '';
          // Voice turn: mark the source so the reply opens a follow-up window.
          if (text) { lastInputWasVoice = true; $('chat-input').value = text; sendMessage(text); }
        }
        // non-OK (e.g. no key) -> silently ignore; server logs the reason.
      } catch (e) {
        if (note && note.parentNode) note.parentNode.removeChild(note);
      }
    }

    micBtn.addEventListener('click', function () {
      if (recording) stopRec(); else startRec();
    });

    // Conversation-mode follow-up hook. speak()'s natural-end handler calls this
    // when the just-finished reply came from a VOICE turn. It opens the mic in
    // auto-listen mode (auto-closes if no speech begins within ~3s). Fully
    // guarded + default-safe: bails out if another recording is active or the
    // Speak toggle is off (in which case ADA isn't talking anyway).
    window.__adaFollowupListen = function () {
      try {
        if (recording) return;                 // already capturing
        const sp = $('speak-toggle');
        if (!sp || !sp.checked) return;         // voice out off -> no conversation loop
        startRec({ autoListen: true });
      } catch (e) { /* never throw */ }
    };
  }

  // FALLBACK: browser Web Speech API (used when MediaRecorder is unavailable).
  function setupBrowserSTT(micBtn) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { micBtn.style.display = 'none'; return; }
    const recog = new SR();
    recog.lang = 'en-GB';
    recog.interimResults = false;
    recog.maxAlternatives = 1;
    let listening = false;

    micBtn.addEventListener('click', function () {
      if (listening) { try { recog.stop(); } catch (e) {} return; }
      stopSpeaking();
      startMicAnalysis();
      setOrbState('listening');
      try { recog.start(); } catch (e) {}
    });
    recog.onstart = function () {
      listening = true;
      micBtn.classList.add('listening');
      setOrbState('listening');
    };
    recog.onend = function () {
      listening = false;
      micBtn.classList.remove('listening');
      stopMicAnalysis();
      if (orb.state === 'listening') setOrbState('idle');
    };
    recog.onerror = function () {
      listening = false;
      micBtn.classList.remove('listening');
      stopMicAnalysis();
      if (orb.state === 'listening') setOrbState('idle');
    };
    recog.onresult = function (ev) {
      const transcript = ev.results && ev.results[0] && ev.results[0][0]
        ? ev.results[0][0].transcript : '';
      if (transcript) {
        $('chat-input').value = transcript;
        sendMessage(transcript);
      }
    };
  }

  // ===========================================================
  //  GREETING (ephemeral — shown + spoken every open, never persisted)
  // ===========================================================
  // Best-effort identity lookup so the greeting can use a first name.
  async function fetchWhoami() {
    try {
      const r = await fetch('/api/jarvis-whoami');
      if (!r.ok) return {};
      const u = await r.json();
      return (u && typeof u === 'object') ? u : {};
    } catch (e) {
      return {};
    }
  }

  // Pick a varied, witty, time-of-day-aware greeting.
  function buildGreeting(firstName) {
    const hour = new Date().getHours();
    let band;
    if (hour < 12) band = 'morning';
    else if (hour < 18) band = 'afternoon';
    else band = 'evening';

    if (firstName) {
      const sets = {
        morning: [
          'Good morning, ' + firstName + '. Systems online — the pipeline survived the night.',
          'Morning, ' + firstName + '. Online and bright-eyed, figuratively speaking.',
          'Good morning, ' + firstName + '. The numbers are awake; shall we?',
          'Morning, ' + firstName + '. ADA online — coffee optional, data ready.'
        ],
        afternoon: [
          'Afternoon, ' + firstName + '. ADA online and caffeinated, metaphorically.',
          'Good afternoon, ' + firstName + '. Still on watch, still composed.',
          'Afternoon, ' + firstName + '. The pipeline has been behaving — mostly.',
          'Good afternoon, ' + firstName + '. Online and at your disposal.'
        ],
        evening: [
          'Evening, ' + firstName + '. Still here, still watching the numbers.',
          'Good evening, ' + firstName + '. ADA online — the deals never quite sleep.',
          'Evening, ' + firstName + '. Online and keeping an eye on things.',
          'Good evening, ' + firstName + '. Burning the midnight pipeline, are we?'
        ]
      };
      const arr = sets[band];
      return arr[Math.floor(Math.random() * arr.length)];
    }

    const neutral = [
      'Systems online. How can I help?',
      'ADA online. What shall we look at?',
      'Online and ready. How may I help?'
    ];
    return neutral[Math.floor(Math.random() * neutral.length)];
  }

  // Render + speak a fresh greeting WITHOUT touching `conversation`/localStorage.
  function greetEphemeral(firstName) {
    const line = buildGreeting(firstName);
    addMessage('jarvis', line); // visible in transcript only
    // Speak after a short beat so voices have a chance to populate.
    setTimeout(function () { speak(line); }, 600);
  }

  // Proactive on-open briefing: AFTER the greeting, fetch a couple of quick
  // signals over the user's scope and, if there's something notable, show +
  // speak it. EPHEMERAL — exactly like the greeting, it is NEVER pushed into
  // `conversation` or localStorage. Non-blocking and fails silently.
  function runOnOpenBriefing() {
    try {
      fetch('/api/jarvis-briefing').then(function (r) {
        if (!r || !r.ok) return;
        return r.json();
      }).then(function (data) {
        var line = data && typeof data.line === 'string' ? data.line.trim() : '';
        if (!line) return;
        addMessage('jarvis', line); // visible only — not persisted
        speak(line);
      }).catch(function () { /* fail silently */ });
    } catch (e) { /* never throw */ }
  }

  // Optional, fully-guarded Web Audio "power-up" tone. Never throws and
  // never blocks; if anything is unavailable it silently does nothing.
  function playBootTone() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const t = ctx.currentTime;
      osc.type = 'sine';
      // quick rising sweep
      osc.frequency.setValueAtTime(220, t);
      osc.frequency.exponentialRampToValueAtTime(660, t + 0.5);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.06, t + 0.08);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.75);
      osc.onended = function () { try { ctx.close(); } catch (e) {} };
    } catch (e) { /* never throw */ }
  }

  // ~1.2s boot-up: orb spins to life + a status line fades/types in, then
  // the existing greeting follows. Everything here is ephemeral/visual and
  // never touches `conversation` or localStorage. Input is not blocked.
  function runBootSequence(onDone) {
    const lbl = $('orb-status');
    const stage = document.querySelector('.orb-stage');
    if (stage) stage.classList.add('booting');
    setOrbState('bootup');
    playBootTone();

    // Type the status line into the orb status label.
    const BOOT_TEXT = 'INITIALIZING… SYSTEMS ONLINE.';
    if (lbl) {
      lbl.textContent = '';
      lbl.style.opacity = '1';
      let i = 0;
      const typer = setInterval(function () {
        i++;
        lbl.textContent = BOOT_TEXT.slice(0, i);
        if (i >= BOOT_TEXT.length) clearInterval(typer);
      }, 38);
    }

    // After the spin-up, settle to idle and run the greeting.
    setTimeout(function () {
      if (stage) stage.classList.remove('booting');
      setOrbState('idle');
      if (typeof onDone === 'function') onDone();
    }, 1200);
  }

  // ===========================================================
  //  BOOT
  // ===========================================================
  // Load any saved conversation from localStorage and render it.
  // Returns true if at least one saved turn was rendered.
  function loadSavedConversation() {
    try {
      const raw = localStorage.getItem(CHAT_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return false;
      conversation = parsed.filter(function (e) {
        return e && (e.role === 'user' || e.role === 'assistant') && typeof e.content === 'string';
      });
      let rendered = false;
      conversation.forEach(function (turn) {
        addMessage(turn.role === 'user' ? 'user' : 'jarvis', turn.content);
        rendered = true;
      });
      return rendered;
    } catch (e) {
      return false;
    }
  }

  // Fetch the logged-in user's SERVER-side memory (cross-device source of
  // truth). Returns an array of {role, content} turns, or null on any failure
  // so the caller can keep the existing localStorage behaviour. Never throws.
  async function fetchServerHistory() {
    try {
      const r = await fetch('/api/jarvis-history');
      if (!r.ok) return null;
      const data = await r.json();
      if (!data || !Array.isArray(data.history)) return null;
      return data.history.filter(function (e) {
        return e && (e.role === 'user' || e.role === 'assistant') && typeof e.content === 'string';
      });
    } catch (e) {
      return null;
    }
  }

  // Replace the on-screen transcript + `conversation` with the server history
  // (server wins for cross-device continuity). Still caches to localStorage.
  function renderServerHistory(turns) {
    try {
      const t = $('transcript');
      if (t) { while (t.firstChild) t.removeChild(t.firstChild); }
      conversation = turns.slice(-40);
      conversation.forEach(function (turn) {
        addMessage(turn.role === 'user' ? 'user' : 'jarvis', turn.content);
      });
      persistConversation(); // keep localStorage as a local cache
    } catch (e) { /* never throw */ }
  }

  function clearConversation() {
    conversation = [];
    try { localStorage.removeItem(CHAT_KEY); } catch (e) {}
    const t = $('transcript');
    if (t) { while (t.firstChild) t.removeChild(t.firstChild); }
  }

  // Add a minimal "Clear" control to the console header.
  function addClearControl() {
    const head = document.querySelector('.console-head');
    if (!head) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'clear-chat-btn';
    btn.textContent = 'Clear';
    btn.title = 'Clear conversation';
    // Minimal inline styling consistent with the HUD palette.
    btn.style.marginLeft = 'auto';
    btn.style.background = 'transparent';
    btn.style.border = '1px solid rgba(200,230,237,0.4)';
    btn.style.color = 'rgba(200,230,237,0.85)';
    btn.style.font = 'inherit';
    btn.style.fontSize = '0.72rem';
    btn.style.letterSpacing = '0.08em';
    btn.style.textTransform = 'uppercase';
    btn.style.padding = '2px 10px';
    btn.style.borderRadius = '4px';
    btn.style.cursor = 'pointer';
    btn.addEventListener('click', clearConversation);
    // Place before the Speak toggle if present, else append.
    const toggle = head.querySelector('.speak-toggle');
    if (toggle) head.insertBefore(btn, toggle);
    else head.appendChild(btn);
  }

  // Restore + persist the AI/Browser voice preference; stop voice on switch.
  function setupVoiceToggle() {
    const t = $('aivoice-toggle');
    if (!t) return;
    try {
      const saved = localStorage.getItem('adaAiVoice');
      if (saved === '0') t.checked = false;
      else if (saved === '1') t.checked = true;
    } catch (e) {}
    t.addEventListener('change', function () {
      try { localStorage.setItem('adaAiVoice', t.checked ? '1' : '0'); } catch (e) {}
      stopSpeaking();
    });
  }

  // Style + wire the "Stop" button (interrupt ADA mid-sentence).
  function wireStopButton() {
    const btn = $('stop-speaking-btn');
    if (!btn) return;
    btn.style.marginLeft = 'auto';
    btn.style.background = 'transparent';
    btn.style.border = '1px solid rgba(245,130,32,0.6)';
    btn.style.color = 'rgba(245,130,32,0.95)';
    btn.style.font = 'inherit';
    btn.style.fontSize = '0.72rem';
    btn.style.letterSpacing = '0.06em';
    btn.style.textTransform = 'uppercase';
    btn.style.padding = '2px 10px';
    btn.style.borderRadius = '4px';
    btn.style.cursor = 'pointer';
    btn.addEventListener('click', function () { stopSpeaking(); });
  }

  // Hands-free wake word: when enabled, a continuous browser recognizer listens
  // for "ADA" and triggers the normal record flow. Experimental; needs the Web
  // Speech API (Chrome/Edge). OFF by default; the mic stays active while on.
  function setupWakeWord() {
    const toggle = $('handsfree-toggle');
    const micBtn = $('mic-btn');
    if (!toggle || !micBtn) return;
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      toggle.disabled = true;
      const lab = toggle.closest ? toggle.closest('label') : null;
      if (lab) lab.title = 'Hands-free needs Chrome or Edge';
      return;
    }

    let wake = null;
    let wantWake = false;     // user enabled hands-free
    let wakePaused = false;   // paused while capturing a command / ADA speaking
    let restartTimer = null;
    const WAKE_RE = /\bada\b/i;

    function startWake() {
      if (!wantWake || wakePaused || wake) return;
      try {
        wake = new SR();
        wake.lang = 'en-GB';
        wake.continuous = true;
        wake.interimResults = true;
        wake.maxAlternatives = 1;
        wake.onresult = onWakeResult;
        wake.onerror = function () {};
        wake.onend = function () {
          wake = null;
          // Chrome stops the recognizer periodically; re-arm while on.
          if (wantWake && !wakePaused) {
            clearTimeout(restartTimer);
            restartTimer = setTimeout(startWake, 400);
          }
        };
        wake.start();
      } catch (e) { wake = null; }
    }

    function stopWake() {
      clearTimeout(restartTimer);
      if (wake) { try { wake.onend = null; wake.stop(); } catch (e) {} wake = null; }
    }

    function onWakeResult(ev) {
      // Ignore while ADA is talking or already capturing a command.
      if (wakePaused || orb.state === 'speaking' || orb.state === 'listening') return;
      let heard = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        if (ev.results[i][0] && ev.results[i][0].transcript) heard += ev.results[i][0].transcript + ' ';
      }
      if (WAKE_RE.test(heard)) {
        wakePaused = true;
        stopWake();
        // Let the recognizer release the mic before MediaRecorder grabs it.
        setTimeout(function () { micBtn.click(); }, 150);
      }
    }

    // Re-arm after a command cycle ends (called from stopRec via this hook).
    window.__adaResumeWake = function () {
      if (!wantWake) return;
      clearTimeout(restartTimer);
      restartTimer = setTimeout(function () { wakePaused = false; startWake(); }, 800);
    };

    toggle.addEventListener('change', function () {
      wantWake = toggle.checked;
      if (wantWake) { wakePaused = false; startWake(); }
      else { stopWake(); }
    });

    // Default-on: if the toggle starts checked (default), arm hands-free at load.
    if (toggle.checked) { wantWake = true; wakePaused = false; startWake(); }
  }

  // ===========================================================
  //  RECENTS (multiple saved conversations)
  // ===========================================================
  // Format an ISO timestamp as a short relative time ("just now", "3h ago",
  // "yesterday", "Apr 12"). Best-effort; returns '' on bad input.
  function relativeTime(iso) {
    try {
      if (!iso) return '';
      const then = new Date(iso).getTime();
      if (!then) return '';
      const diff = Date.now() - then;
      const min = Math.floor(diff / 60000);
      if (min < 1) return 'just now';
      if (min < 60) return min + 'm ago';
      const hr = Math.floor(min / 60);
      if (hr < 24) return hr + 'h ago';
      const day = Math.floor(hr / 24);
      if (day === 1) return 'yesterday';
      if (day < 7) return day + 'd ago';
      return new Date(then).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    } catch (e) { return ''; }
  }

  // Clear the transcript + in-page conversation (used by New chat and on open).
  function resetTranscript() {
    conversation = [];
    try { localStorage.removeItem(CHAT_KEY); } catch (e) {}
    const t = $('transcript');
    if (t) { while (t.firstChild) t.removeChild(t.firstChild); }
  }

  // Render the Recents rows from the server list. Empty/failed -> empty note.
  function renderRecents(list) {
    const box = $('recents-list');
    if (!box) return;
    while (box.firstChild) box.removeChild(box.firstChild);
    const items = Array.isArray(list) ? list : [];
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'recents-empty';
      empty.textContent = 'No conversations yet.';
      box.appendChild(empty);
      return;
    }
    items.forEach(function (c) {
      if (!c || !c.id) return;
      const row = document.createElement('div');
      row.className = 'recents-item' + (c.id === currentConversationId ? ' active' : '');
      row.setAttribute('data-id', c.id);

      const main = document.createElement('div');
      main.className = 'recents-item-main';
      const title = document.createElement('div');
      title.className = 'recents-item-title';
      title.textContent = c.title || 'New chat';
      const time = document.createElement('div');
      time.className = 'recents-item-time';
      time.textContent = relativeTime(c.updatedAt);
      main.appendChild(title);
      main.appendChild(time);

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'recents-item-del';
      del.title = 'Delete conversation';
      del.setAttribute('aria-label', 'Delete conversation');
      del.textContent = '×';

      main.addEventListener('click', function () { openConversation(c.id); });
      del.addEventListener('click', function (ev) {
        ev.stopPropagation();
        deleteConversation(c.id);
      });

      row.appendChild(main);
      row.appendChild(del);
      box.appendChild(row);
    });
  }

  // Fetch + render the Recents list. Degrades gracefully (empty) on failure.
  function loadRecents() {
    try {
      fetch('/api/jarvis-conversations').then(function (r) {
        if (!r || !r.ok) return { conversations: [] };
        return r.json();
      }).then(function (data) {
        renderRecents(data && Array.isArray(data.conversations) ? data.conversations : []);
      }).catch(function () { renderRecents([]); });
    } catch (e) { renderRecents([]); }
  }

  // Open a saved conversation: stop any speech, clear the transcript, load and
  // render its messages, set it active, refresh row highlight, close drawer.
  function openConversation(id) {
    if (!id) return;
    stopSpeaking();
    try {
      fetch('/api/jarvis-conversation?id=' + encodeURIComponent(id)).then(function (r) {
        if (!r || !r.ok) return null;
        return r.json();
      }).then(function (data) {
        if (!data || !Array.isArray(data.messages)) return;
        resetTranscript();
        currentConversationId = data.id || id;
        data.messages.forEach(function (m) {
          if (!m || !m.content) return;
          addMessage(m.role === 'user' ? 'user' : 'jarvis', m.content);
          conversation.push({ role: m.role === 'user' ? 'user' : 'assistant', content: m.content });
        });
        persistConversation();
        loadRecents();          // refresh highlight
        closeRecents();
      }).catch(function () { /* leave current view intact */ });
    } catch (e) { /* never throw */ }
  }

  // Start a fresh, unsaved chat. Clears the view; leaves Recents intact and
  // deletes nothing. Optionally re-shows an ephemeral greeting.
  function startNewChat(opts) {
    stopSpeaking();
    resetTranscript();
    currentConversationId = null;
    loadRecents();              // clears any active highlight
    if (opts && opts.greet) {
      const u = window.__adaWhoami || {};
      greetEphemeral(u && u.firstName ? u.firstName : null);
    }
  }

  // Delete a conversation server-side, remove its row; if it was active,
  // behave like New chat (but no greeting — silent).
  function deleteConversation(id) {
    if (!id) return;
    try {
      fetch('/api/jarvis-conversation?id=' + encodeURIComponent(id), { method: 'DELETE' })
        .catch(function () {});
    } catch (e) {}
    if (id === currentConversationId) {
      resetTranscript();
      currentConversationId = null;
    }
    // Optimistically remove the row, then refresh from server.
    try {
      const row = document.querySelector('.recents-item[data-id="' + id + '"]');
      if (row && row.parentNode) row.parentNode.removeChild(row);
    } catch (e) {}
    loadRecents();
  }

  function openRecents() {
    const d = $('recents-drawer'), s = $('recents-scrim'), t = $('recents-toggle');
    if (d) { d.hidden = false; requestAnimationFrame(function () { d.classList.add('open'); }); }
    if (s) { s.hidden = false; requestAnimationFrame(function () { s.classList.add('open'); }); }
    if (t) t.setAttribute('aria-expanded', 'true');
  }
  function closeRecents() {
    const d = $('recents-drawer'), s = $('recents-scrim'), t = $('recents-toggle');
    if (d) { d.classList.remove('open'); setTimeout(function () { d.hidden = true; }, 240); }
    if (s) { s.classList.remove('open'); setTimeout(function () { s.hidden = true; }, 240); }
    if (t) t.setAttribute('aria-expanded', 'false');
  }

  // Wire the drawer toggle, close, scrim, and New chat button.
  function setupRecents() {
    const toggle = $('recents-toggle');
    const closeBtn = $('recents-close');
    const scrim = $('recents-scrim');
    const newBtn = $('new-chat-btn');
    if (toggle) toggle.addEventListener('click', function () {
      const d = $('recents-drawer');
      if (d && d.classList.contains('open')) closeRecents(); else openRecents();
    });
    if (closeBtn) closeBtn.addEventListener('click', closeRecents);
    if (scrim) scrim.addEventListener('click', closeRecents);
    if (newBtn) newBtn.addEventListener('click', function () {
      startNewChat({ greet: true });
      closeRecents();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeRecents();
    });
  }

  function boot() {
    initOrb();

    // Wire chat form
    const form = $('chat-form');
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      // Typed path: this is NOT a voice turn, so no follow-up window after the reply.
      lastInputWasVoice = false;
      sendMessage($('chat-input').value);
    });

    setupRecognition();
    addClearControl();
    wireStopButton();
    setupVoiceToggle();
    setupWakeWord();
    setupRecents();

    // Each open starts a FRESH new chat: empty transcript, no active
    // conversation id. We deliberately do NOT auto-load the old single rolling
    // log (the legacy fetchServerHistory/renderServerHistory/loadSavedConversation
    // remain defined but unused here). Prior chats live in the Recents drawer.
    resetTranscript();
    currentConversationId = null;

    // Populate the Recents list (best-effort; failure -> empty list, chat still works).
    loadRecents();

    // Play a brief (~1.2s) boot-up — orb spins to life + a status line types in —
    // and ONLY after that show a fresh, ephemeral greeting + on-open briefing.
    // Both stay EPHEMERAL: rendered + spoken but never pushed into `conversation`,
    // localStorage, or any saved conversation.
    const whoamiPromise = fetchWhoami();
    runBootSequence(function () {
      whoamiPromise.then(function (u) {
        window.__adaWhoami = u || {};
        greetEphemeral(u && u.firstName ? u.firstName : null);
        // AFTER the greeting (which speaks ~600ms in), run the proactive
        // briefing so it doesn't talk over the greeting. Ephemeral + silent.
        setTimeout(runOnOpenBriefing, 4200);
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
