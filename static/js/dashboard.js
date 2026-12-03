// TripPack dashboard scripts (admin and business)
// Ask before deleting when a form has a data-confirm message
document.addEventListener("submit", function (e) {
  var message = e.target.getAttribute("data-confirm");
  if (message && !confirm(message)) e.preventDefault();
});

// Location picker on the Add / edit tab
"use strict";
(function () {
    var la = document.getElementById('lat'), ln = document.getElementById('lng'), box = document.getElementById('pick'), d = document.getElementById('dest');
    if (!la || !box || typeof L === 'undefined') {
        if (box)
            box.innerHTML = '<p class=empty>The map needs internet. You can type the latitude and longitude instead.</p>';
        return;
    }
    var y = parseFloat(la.value), x = parseFloat(ln.value), has = !isNaN(y) && !isNaN(x), o = d.selectedOptions[0];
    var m = L.map(box).setView(has ? [y, x] : [+o.dataset.lat, +o.dataset.lng], has ? 15 : 12);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '&copy; OpenStreetMap' }).addTo(m);
    var k = has ? L.marker([y, x]).addTo(m) : null;
    function put(a, b) { la.value = a.toFixed(6); ln.value = b.toFixed(6); if (k)
        k.setLatLng([a, b]);
    else
        k = L.marker([a, b]).addTo(m); }
    m.on('click', function (e) { put(e.latlng.lat, e.latlng.lng); });
    d.onchange = function () { var s = d.selectedOptions[0]; if (!k)
        m.setView([+s.dataset.lat, +s.dataset.lng], 12); };
    document.getElementById('here').onclick = function () {
        if (!navigator.geolocation) {
            alert('Location is not available on this device.');
            return;
        }
        navigator.geolocation.getCurrentPosition(function (p) { put(p.coords.latitude, p.coords.longitude); m.setView([p.coords.latitude, p.coords.longitude], 16); }, function () { alert('Could not get your location. Tap the map instead.'); });
    };
    [la, ln].forEach(function (i) { i.onchange = function () { var a = parseFloat(la.value), b = parseFloat(ln.value); if (!isNaN(a) && !isNaN(b)) {
        put(a, b);
        m.setView([a, b], 15);
    } }; });
    setTimeout(function () { m.invalidateSize(); }, 300);
})();


// Audio recorder (record in the browser instead of uploading a file)
"use strict";
(function () {
    var box = document.getElementById('recorder'), fileInput = document.getElementById('audio-file');
    if (!box || !fileInput) return;
    var startB = document.getElementById('rec-start'), stopB = document.getElementById('rec-stop'), discardB = document.getElementById('rec-discard');
    var timeEl = document.getElementById('rec-time'), preview = document.getElementById('rec-preview'), msg = document.getElementById('rec-msg');
    var fileLabel = document.getElementById('file-label');
    var MAX = 5 * 60; // seconds
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
        return; // recorder stays hidden; the upload field still works
    }
    box.hidden = false;
    var types = [['audio/mp4', '.m4a'], ['audio/ogg;codecs=opus', '.ogg'], ['audio/webm;codecs=opus', '.webm'], ['audio/webm', '.webm']];
    var chosen = types.filter(function (t) { return MediaRecorder.isTypeSupported(t[0]); })[0] || ['', '.webm'];
    var rec = null, stream = null, chunks = [], timer = null, secs = 0, url = null;
    function fmt(n) { return Math.floor(n / 60) + ':' + ('0' + (n % 60)).slice(-2); }
    function stopTracks() { if (stream) stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; }
    function reset() {
        if (url) { URL.revokeObjectURL(url); url = null; }
        preview.hidden = true; preview.removeAttribute('src'); discardB.hidden = true;
        fileInput.value = ''; fileInput.required = true; fileLabel.hidden = false;
        timeEl.textContent = '0:00';
    }
    function finish() {
        clearInterval(timer); stopTracks();
        startB.hidden = false; startB.textContent = '\u25CF Record again'; stopB.hidden = true;
        if (!chunks.length) { msg.textContent = 'Nothing was recorded. Try again.'; return; }
        var type = (rec && rec.mimeType) || chosen[0] || 'audio/webm';
        var blob = new Blob(chunks, { type: type });
        var ext = type.indexOf('mp4') > -1 ? '.m4a' : type.indexOf('ogg') > -1 ? '.ogg' : '.webm';
        var file = new File([blob], 'recording-' + Date.now() + ext, { type: type });
        try {
            var dt = new DataTransfer(); dt.items.add(file); fileInput.files = dt.files;
        } catch (e) { msg.textContent = 'This browser cannot attach the recording. Please upload a file instead.'; return; }
        url = URL.createObjectURL(blob); preview.src = url; preview.hidden = false; discardB.hidden = false;
        fileLabel.hidden = true;
        msg.textContent = 'Recording ready (' + fmt(secs) + '). Listen, then press Upload audio to save it.';
    }
    startB.onclick = function () {
        reset(); chunks = []; secs = 0;
        navigator.mediaDevices.getUserMedia({ audio: true }).then(function (s) {
            stream = s;
            try { rec = chosen[0] ? new MediaRecorder(s, { mimeType: chosen[0] }) : new MediaRecorder(s); }
            catch (e) { rec = new MediaRecorder(s); }
            rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
            rec.onstop = finish;
            rec.start();
            startB.hidden = true; stopB.hidden = false;
            msg.textContent = 'Recording\u2026 speak clearly, then tap Stop.';
            timer = setInterval(function () {
                secs++; timeEl.textContent = fmt(secs);
                if (secs >= MAX) stopB.click();
            }, 1000);
        }).catch(function () {
            msg.textContent = 'Could not use the microphone. Allow microphone access (the site must be on HTTPS or localhost), or upload a file instead.';
        });
    };
    stopB.onclick = function () { if (rec && rec.state !== 'inactive') rec.stop(); };
    discardB.onclick = function () { reset(); startB.textContent = '\u25CF Record'; msg.textContent = 'Recording discarded.'; };
    fileInput.addEventListener('change', function () { if (fileInput.files.length && !url) msg.textContent = 'File chosen. Press Upload audio to save it.'; });
})();

// Weekly report: print / save as PDF
document.querySelectorAll('[data-print]').forEach(function (b) { b.addEventListener('click', function () { window.print(); }); });
