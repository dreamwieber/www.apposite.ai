// Newsletter signup for apposite.ai, posting to our listmonk install at lists.apposite.ai.
//
// Markup: <form class="subscribe-form" data-lists="LIST_UUID[,LIST_UUID]"> containing
// input.subscribe-input (the email), an optional hidden honeypot input.subscribe-trap, and a
// sibling .signup-msg element for status text. The inputs deliberately have no name attribute:
// without JavaScript the form just opens listmonk's signup page, with no email in the URL.
//
// listmonk only accepts a signup that carries a solved ALTCHA proof-of-work challenge, which
// keeps out the bots that simply POST to the form. The challenge is solved in a background
// worker, starting when the visitor first focuses the field, so there is nothing to click.
// Signups are double opt-in: listmonk emails a confirmation link.
(function () {
  var BASE = 'https://lists.apposite.ai';

  var workerSrc =
    'onmessage = async function (e) {' +
    '  var d = e.data, enc = new TextEncoder();' +
    '  var want = d.challenge.match(/../g).map(function (h) { return parseInt(h, 16); });' +
    '  for (var n = 0; n <= d.max; n++) {' +
    '    var got = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(d.salt + n)));' +
    '    var ok = true;' +
    '    for (var i = 0; i < want.length; i++) { if (got[i] !== want[i]) { ok = false; break; } }' +
    '    if (ok) { postMessage(n); return; }' +
    '  }' +
    '  postMessage(-1);' +
    '};';

  // Resolves to { payload, expires } where payload is what listmonk expects in the "altcha" field.
  function solve() {
    return fetch(BASE + '/api/public/captcha/altcha').then(function (r) {
      if (!r.ok) throw new Error('challenge ' + r.status);
      return r.json();
    }).then(function (ch) {
      return new Promise(function (resolve, reject) {
        var url = URL.createObjectURL(new Blob([workerSrc], { type: 'text/javascript' }));
        var w = new Worker(url);
        var done = function () { w.terminate(); URL.revokeObjectURL(url); };
        w.onerror = function (err) { done(); reject(err); };
        w.onmessage = function (e) {
          done();
          if (e.data < 0) return reject(new Error('no solution'));
          var m = /expires=(\d+)/.exec(ch.salt);
          resolve({
            expires: m ? Number(m[1]) * 1000 : Date.now() + 60000,
            payload: btoa(JSON.stringify({
              algorithm: ch.algorithm, challenge: ch.challenge, number: e.data,
              salt: ch.salt, signature: ch.signature
            }))
          });
        };
        w.postMessage({ salt: ch.salt, challenge: ch.challenge, max: ch.maxNumber });
      });
    });
  }

  function setup(form) {
    var email = form.querySelector('.subscribe-input');
    var msg = form.parentNode.querySelector('.signup-msg');
    var lists = (form.getAttribute('data-lists') || '').split(',').filter(Boolean);
    var pending = null;

    function say(text, done) {
      if (!msg) return;
      msg.textContent = text;
      msg.classList.toggle('done', !!done);
    }
    // A solved challenge is single-use and expires, so keep one ready and replace it when stale.
    function captcha() {
      if (!pending) {
        pending = solve();
        pending.catch(function () { pending = null; });
      }
      return pending.then(function (c) {
        if (c.expires - Date.now() > 15000) return c.payload;
        pending = null;
        return captcha();
      });
    }

    email.addEventListener('focus', function () { captcha().catch(function () {}); }, { once: true });

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!email.checkValidity()) { say('Please enter a valid email.'); email.focus(); return; }
      form.setAttribute('aria-busy', 'true');
      say('');
      captcha().then(function (payload) {
        pending = null;
        var body = new URLSearchParams();
        body.append('email', email.value.trim());
        lists.forEach(function (l) { body.append('l', l); });
        var trap = form.querySelector('.subscribe-trap');
        body.append('nonce', trap ? trap.value : '');
        body.append('altcha', payload);
        return fetch(BASE + '/subscription/form', { method: 'POST', body: body });
      }).then(function (r) {
        return r.text().then(function (html) {
          form.removeAttribute('aria-busy');
          if (!r.ok) { say('Something went wrong. Please try again.'); return; }
          if (/Subscribed successfully/i.test(html)) say('You’re already on the list.', true);
          else say('Almost there — check your inbox to confirm.', true);
          form.reset();
        });
      }).catch(function () {
        form.removeAttribute('aria-busy');
        say('Couldn’t reach the signup service. Please try again.');
      });
    });
  }

  Array.prototype.forEach.call(document.querySelectorAll('form.subscribe-form[data-lists]'), setup);
})();
