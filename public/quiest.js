/* quiest.js — onglet « Qui est-ce ? » (1 contre 1). Vit dans son propre Shadow DOM, chargé à la première ouverture de l'onglet.
   Le serveur (api/quiest.js) connaît les secrets et répond aux questions ; ici on ne fait que l'affichage. */
(function () {
  "use strict";
  var API = "/api/quiest", KEY = "quiest_session", POLL_MS = 2000;
  var BASE = "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/";
  var TYPE_COL = { normal: "#A8A77A", fire: "#EE8130", water: "#6390F0", grass: "#7AC74C", electric: "#E5B90F", ice: "#6FC7C3", fighting: "#C22E28", poison: "#A33EA1", ground: "#C9A23F", flying: "#8D74E8", psychic: "#F95587", bug: "#8FA015", rock: "#A28F2C", ghost: "#735797", dragon: "#6F35FC", dark: "#705746", steel: "#8E8EAA", fairy: "#D685AD" };
  var CATS = [["type", "Types"], ["color", "Couleurs"], ["gen", "Génération"], ["misc", "Divers"]];
  var GEN_LABELS = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX"];

  var S = {
    wrap: null, host: null, sess: null, st: null, err: "", busy: false, timer: null, lastKey: "", prevTurn: null,
    name: "", code: "", gens: [1, 2, 3, 4, 5, 6, 7, 8, 9],
    ui: { mode: "flip", qopen: false, qcat: "type", pick: null, auto: false, quit: false }, flips: {}
  };

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(cls, text, fn) { var b = el("button", "btn " + (cls || ""), text); b.type = "button"; if (fn) b.onclick = fn; return b; }
  function sprite(id) { return BASE + id + ".png"; }
  function loadSess() { try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) { return null; } }
  function saveSess(s) { try { if (s) localStorage.setItem(KEY, JSON.stringify(s)); else localStorage.removeItem(KEY); } catch (e) {} }
  function profile() { try { return window.PokeProfile && window.PokeProfile.get && window.PokeProfile.get(); } catch (e) { return null; } }

  var CSS = [
    ":host{all:initial;display:block;font-family:'Nunito',system-ui,sans-serif;color:#1d1d1f;}",
    ".wrap{max-width:600px;margin:0 auto;padding:14px 10px 40px;}",
    ".card{background:#fff;border-radius:20px;padding:14px;box-shadow:0 6px 24px rgba(0,0,0,.12);margin-bottom:12px;}",
    ":host(.dark) .card{background:#252a36;color:#f2f3f7;}",
    "h2{margin:0;font-size:21px;font-weight:900;} p.sub{margin:6px 0 0;font-size:13.5px;line-height:1.45;opacity:.75;font-weight:700;}",
    ".btn{border:0;border-radius:12px;padding:10px 14px;font:900 14px 'Nunito',sans-serif;cursor:pointer;background:#e9ebf1;color:#1d1d1f;}",
    ":host(.dark) .btn{background:#3a4152;color:#f2f3f7;} .btn:active{transform:scale(.96);} .btn[disabled]{opacity:.5;cursor:default;}",
    ".btn.red{background:var(--red,#e23b30);color:#fff;} .btn.green{background:#2fa84f;color:#fff;} .btn.full{width:100%;}",
    ".row{display:flex;gap:8px;align-items:center;} .row>*{min-width:0;} .grow{flex:1;}",
    "input[type=text]{box-sizing:border-box;width:100%;padding:11px 12px;border-radius:12px;border:2px solid rgba(127,127,127,.3);font:800 15px 'Nunito',sans-serif;background:transparent;color:inherit;margin-top:8px;}",
    "input[type=text]:focus{outline:none;border-color:var(--red,#e23b30);} .code-in{text-transform:uppercase;letter-spacing:4px;text-align:center;}",
    ".lbl{font-size:12px;font-weight:900;opacity:.6;margin-top:12px;text-transform:uppercase;letter-spacing:.04em;}",
    ".chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;} .chip{border:2px solid rgba(127,127,127,.3);background:transparent;color:inherit;border-radius:999px;padding:5px 11px;font:900 12px 'Nunito',sans-serif;cursor:pointer;opacity:.7;}",
    ".chip.on{background:var(--red,#e23b30);border-color:var(--red,#e23b30);color:#fff;opacity:1;}",
    ".err{color:#d12a20;font-weight:800;font-size:13px;margin-top:10px;} .sep{height:1px;background:rgba(127,127,127,.25);margin:16px 0;}",
    ".bigcode{font:900 40px 'Silkscreen',monospace;letter-spacing:8px;text-align:center;margin:14px 0 4px;}",
    ".wait{text-align:center;font-weight:800;opacity:.7;margin:8px 0 14px;}",
    /* Partie */
    ".vs{display:flex;align-items:center;gap:8px;} .pl{flex:1;min-width:0;display:flex;align-items:center;gap:8px;} .pl.r{flex-direction:row-reverse;text-align:right;}",
    ".av{width:40px;height:40px;border-radius:50%;border:3px solid #bbb;background:#fff;object-fit:contain;image-rendering:pixelated;flex:none;} .pl.turn .av{border-color:#2fa84f;box-shadow:0 0 0 3px rgba(47,168,79,.35);}",
    ".nm{font-weight:900;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px;} .off{font-size:11px;opacity:.6;font-weight:800;}",
    ".score{font:900 22px 'Nunito',sans-serif;white-space:nowrap;}",
    ".status{margin-top:10px;text-align:center;font-weight:900;font-size:15px;padding:8px;border-radius:12px;background:rgba(127,127,127,.14);}",
    ".status.me{background:#2fa84f;color:#fff;}",
    ".secret{display:flex;align-items:center;gap:12px;} .secret img{width:64px;height:64px;object-fit:contain;image-rendering:pixelated;background:rgba(127,127,127,.15);border-radius:14px;flex:none;}",
    ".secret b{display:block;font-size:17px;} .secret small{opacity:.7;font-weight:700;font-size:12px;}",
    ".acts{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;} .acts .btn{flex:1;white-space:nowrap;} .acts .btn.on{outline:3px solid var(--red,#e23b30);}",
    ".qpanel{margin-bottom:10px;} .qlist{display:grid;grid-template-columns:minmax(0,1fr);gap:6px;margin-top:8px;max-height:280px;overflow:auto;}",
    ".q{display:flex;justify-content:space-between;gap:8px;text-align:left;border:0;border-radius:10px;padding:9px 11px;background:rgba(127,127,127,.14);color:inherit;font:800 13.5px 'Nunito',sans-serif;cursor:pointer;} .q small{opacity:.6;white-space:nowrap;} .q[disabled]{opacity:.35;cursor:default;}",
    ".board{display:grid;grid-template-columns:repeat(auto-fill,minmax(76px,1fr));gap:6px;}",
    ".c{position:relative;box-sizing:border-box;min-width:0;border:3px solid transparent;border-radius:14px;background:rgba(127,127,127,.14);padding:4px 2px 5px;cursor:pointer;text-align:center;color:inherit;font:inherit;transition:opacity .2s,filter .2s,transform .15s;}",
    ".c img{width:100%;aspect-ratio:1;object-fit:contain;image-rendering:pixelated;display:block;} .c .n{font-size:10.5px;font-weight:900;line-height:1.15;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0 2px;}",
    ".c .t{display:flex;justify-content:center;gap:3px;margin-top:2px;height:7px;} .c .t i{width:7px;height:7px;border-radius:50%;display:block;}",
    ".c.down{opacity:.22;filter:grayscale(1);} .c.down::after{content:'✕';position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font:900 34px sans-serif;color:#d12a20;opacity:.9;}",
    ".c.pick{border-color:var(--red,#e23b30);transform:scale(1.05);} .c.mine{border-color:#2fa84f;} .c.theirs{border-color:#f5b400;} .c:active{transform:scale(.96);}",
    ".conf{display:flex;gap:8px;align-items:center;margin-bottom:10px;padding:10px;border-radius:14px;background:rgba(226,59,48,.14);} .conf span{flex:1;font-weight:900;font-size:14px;}",
    ".log{list-style:none;margin:8px 0 0;padding:0;display:grid;gap:5px;font-size:13px;font-weight:700;} .log li{padding:6px 9px;border-radius:10px;background:rgba(127,127,127,.12);} .log li.me{border-left:4px solid #3a86d6;} .log li.opp{border-left:4px solid #e23b30;}",
    ".res{text-align:center;} .res h2{font-size:26px;} .res .rv{display:flex;justify-content:center;gap:16px;margin:12px 0;} .res .rv div{font-size:12px;font-weight:800;} .res img{display:block;width:72px;height:72px;object-fit:contain;image-rendering:pixelated;margin:0 auto 2px;}",
    ".hint{font-size:12.5px;font-weight:700;opacity:.7;margin:0 0 8px;}"
  ].join("\n");

  // ---------- Réseau ----------
  function call(method, body, query) {
    var url = API + (query ? "?" + query : "");
    var opt = { method: method, cache: "no-store" };
    if (body) { opt.headers = { "Content-Type": "application/json" }; opt.body = JSON.stringify(body); }
    return fetch(url, opt).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) { var e = new Error(j.error || "Erreur " + r.status); e.status = r.status; throw e; } return j; });
    });
  }
  function act(body, then) {
    if (S.busy) return; S.busy = true; S.err = ""; render();
    var p = S.sess ? Object.assign({ code: S.sess.code, playerId: S.sess.playerId }, body) : body;
    return call("POST", p).then(function (j) { S.busy = false; if (then) then(j); return poll(true); })
      .catch(function (e) { S.busy = false; S.err = e.message || "Erreur réseau"; render(); });
  }

  function poll(force) {
    if (!S.sess) return Promise.resolve();
    return call("GET", null, "code=" + encodeURIComponent(S.sess.code) + "&playerId=" + encodeURIComponent(S.sess.playerId))
      .then(function (st) {
        S.st = st; S.err = "";
        var key = st.seq + "|" + (st.opp ? st.opp.online : "") + "|" + (st.opp ? st.opp.left : "");
        if (st.turn === "you" && S.prevTurn && S.prevTurn !== "you" && window.toast) { window.toast("À toi de jouer !", { icon: "🕵️", ttl: 2500 }); try { navigator.vibrate && navigator.vibrate(80); } catch (e) {} }
        S.prevTurn = st.turn;
        if (force || key !== S.lastKey) { S.lastKey = key; loadFlips(); render(); }
      })
      .catch(function (e) {
        if (e.status === 403 || e.status === 404) { saveSess(null); S.sess = null; S.st = null; S.err = e.message; render(); }
      });
  }

  // ---------- Cartes retournées (mémorisées le temps de la manche) ----------
  function flipKey() { return "qe_flips_" + S.sess.code + "_" + (S.st ? S.st.rounds : 0); }
  function loadFlips() { try { S.flips = JSON.parse(sessionStorage.getItem(flipKey()) || "{}") || {}; } catch (e) { S.flips = {}; } }
  function saveFlips() { try { sessionStorage.setItem(flipKey(), JSON.stringify(S.flips)); } catch (e) {} }
  function autoDim(st) {
    var d = {}, qs = {};
    st.questions.forEach(function (q) { qs[q.id] = q; });
    st.log.forEach(function (l) {
      if (l.by !== "you" || l.kind !== "ask" || !qs[l.qid]) return;
      var yes = {}; qs[l.qid].yes.forEach(function (i) { yes[i] = 1; });
      st.board.forEach(function (b) { if (l.ans ? !yes[b.id] : yes[b.id]) d[b.id] = 1; });
    });
    return d;
  }

  // ---------- Écrans ----------
  function lobby(c) {
    var card = el("div", "card"); c.appendChild(card);
    card.appendChild(el("h2", "", "🕵️ Qui est-ce ?"));
    card.appendChild(el("p", "sub", "1 contre 1 : vous avez le même plateau de 24 Pokémon, chacun en cache un. Pose des questions Oui/Non à tour de rôle, élimine les cartes… et devine le Pokémon de l'autre en premier !"));
    var pr = profile();
    if (!S.name) S.name = (pr && pr.name) || (function () { try { return localStorage.getItem("qe_name") || ""; } catch (e) { return ""; } })();
    var ni = el("input"); ni.type = "text"; ni.maxLength = 16; ni.placeholder = "Ton pseudo"; ni.value = S.name; ni.oninput = function () { S.name = ni.value; };
    card.appendChild(el("div", "lbl", "Pseudo")); card.appendChild(ni);

    card.appendChild(el("div", "lbl", "Générations du plateau"));
    var chips = el("div", "chips"); card.appendChild(chips);
    GEN_LABELS.forEach(function (lb, i) {
      var g = i + 1, on = S.gens.indexOf(g) >= 0;
      var b = el("button", "chip" + (on ? " on" : ""), lb); b.type = "button";
      b.onclick = function () { var k = S.gens.indexOf(g); if (k >= 0) { if (S.gens.length > 1) S.gens.splice(k, 1); } else S.gens.push(g); render(); };
      chips.appendChild(b);
    });
    var cr = btn("red full", S.busy ? "Création du plateau…" : "➕ Créer une partie", function () {
      var name = S.name.trim(); if (!name) { S.err = "Choisis un pseudo."; render(); return; }
      try { localStorage.setItem("qe_name", name); } catch (e) {}
      act({ action: "create", name: name, avatar: pr && pr.favId || null, gens: S.gens }, function (j) { S.sess = { code: j.code, playerId: j.playerId }; saveSess(S.sess); });
    });
    cr.disabled = S.busy; cr.style.marginTop = "14px"; card.appendChild(cr);
    card.appendChild(el("div", "sep"));
    card.appendChild(el("div", "lbl", "Ou rejoindre un ami"));
    var ci = el("input", "code-in"); ci.type = "text"; ci.maxLength = 5; ci.placeholder = "CODE"; ci.value = S.code; ci.oninput = function () { S.code = ci.value.toUpperCase(); ci.value = S.code; };
    card.appendChild(ci);
    var jb = btn("green full", "🎟️ Rejoindre", function () {
      var name = S.name.trim(); if (!name) { S.err = "Choisis un pseudo."; render(); return; }
      if (S.code.trim().length < 5) { S.err = "Entre le code à 5 caractères."; render(); return; }
      try { localStorage.setItem("qe_name", name); } catch (e) {}
      act({ action: "join", code: S.code.trim(), name: name, avatar: pr && pr.favId || null }, function (j) { S.sess = { code: j.code, playerId: j.playerId }; saveSess(S.sess); });
    });
    jb.disabled = S.busy; jb.style.marginTop = "10px"; card.appendChild(jb);
    if (S.err) card.appendChild(el("div", "err", S.err));
  }

  function waiting(c) {
    var card = el("div", "card"); c.appendChild(card);
    card.appendChild(el("h2", "", "⏳ En attente d'un adversaire"));
    card.appendChild(el("div", "bigcode", S.sess.code));
    card.appendChild(el("div", "wait", "Donne ce code à ton ami : il ouvre l'onglet « Qui est-ce ? » et le saisit."));
    var r = el("div", "row"); card.appendChild(r);
    var cp = btn("grow", "📋 Copier le code", function () { try { navigator.clipboard.writeText(S.sess.code); cp.textContent = "✅ Copié"; } catch (e) {} });
    r.appendChild(cp);
    r.appendChild(btn("", "Annuler", function () { act({ action: "leave" }, function () { saveSess(null); S.sess = null; S.st = null; }); }));
    if (S.err) card.appendChild(el("div", "err", S.err));
  }

  function playerBox(p, turn, right) {
    var box = el("div", "pl" + (turn ? " turn" : "") + (right ? " r" : ""));
    var av = el("img", "av"); av.alt = ""; if (p && p.avatar) av.src = sprite(p.avatar); else av.style.visibility = "hidden"; box.appendChild(av);
    var w = el("div", ""); w.style.minWidth = 0; box.appendChild(w);
    w.appendChild(el("div", "nm", p ? p.name : "?"));
    if (p && right && !p.online) w.appendChild(el("div", "off", p.left ? "a quitté" : "hors ligne"));
    return box;
  }

  function game(c) {
    var st = S.st, myTurn = st.turn === "you", done = st.phase === "done", u = S.ui;
    var byId = {}; st.board.forEach(function (m) { byId[m.id] = m; });

    var head = el("div", "card"); c.appendChild(head);
    var vs = el("div", "vs"); head.appendChild(vs);
    vs.appendChild(playerBox(st.you, myTurn, false));
    vs.appendChild(el("div", "score", st.you.score + " – " + st.opp.score));
    vs.appendChild(playerBox(st.opp, st.turn === "opp", true));
    if (!done) {
      var s = el("div", "status" + (myTurn ? " me" : ""), myTurn ? "🟢 À toi de jouer !" : "⏳ " + st.opp.name + " réfléchit…");
      head.appendChild(s);
    }

    if (done) {
      var res = el("div", "card res"); c.appendChild(res);
      var win = st.winner === "you", last = st.log[st.log.length - 1];
      res.appendChild(el("h2", "", win ? "🏆 Victoire !" : "😵 Perdu…"));
      var why = st.reason === "left" ? (win ? "Ton adversaire a quitté la partie." : "Tu as quitté la partie.")
        : st.reason === "guess" ? (win ? "Tu as trouvé " + (last && last.text) + " !" : st.opp.name + " a trouvé ton Pokémon : " + (last && last.text) + ".")
        : (win ? st.opp.name + " s'est trompé en devinant " + (last && last.text) + "." : "Ce n'était pas " + (last && last.text) + ".");
      res.appendChild(el("p", "sub", why));
      var rv = el("div", "rv"); res.appendChild(rv);
      [["Ton secret", st.secret], [st.opp.name, st.oppSecret]].forEach(function (x) {
        var d = el("div"); if (x[1]) { var im = el("img"); im.alt = ""; im.src = sprite(x[1]); d.appendChild(im); d.appendChild(el("div", "", byId[x[1]] ? byId[x[1]].name : "?")); } rv.appendChild(d);
        d.insertBefore(el("div", "", x[0]), d.firstChild);
      });
      var rr = el("div", "row"); res.appendChild(rr);
      var rm = btn("red grow", S.busy ? "Nouveau plateau…" : "🔁 Revanche", function () { act({ action: "rematch" }); });
      rm.disabled = S.busy || st.opp.left; rr.appendChild(rm);
      rr.appendChild(btn("", "🚪 Quitter", function () { act({ action: "leave" }, function () { saveSess(null); S.sess = null; S.st = null; }); }));
      if (S.err) res.appendChild(el("div", "err", S.err));
    } else {
      var sc = el("div", "card secret"); c.appendChild(sc);
      var sm = byId[st.secret];
      var im = el("img"); im.alt = ""; im.src = sprite(st.secret); sc.appendChild(im);
      var tx = el("div"); sc.appendChild(tx);
      tx.appendChild(el("small", "", "TON POKÉMON SECRET"));
      tx.appendChild(el("b", "", sm ? sm.name : "?"));
      tx.appendChild(el("small", "", "Ne le dis pas : ton adversaire doit le deviner !"));

      var acts = el("div", "acts"); c.appendChild(acts);
      var ask = btn(u.qopen ? "on" : "", "❓ Question", function () { u.qopen = !u.qopen; u.mode = "flip"; u.pick = null; render(); }); ask.disabled = !myTurn;
      var gs = btn(u.mode === "guess" ? "on" : "", "🎯 Je devine", function () { u.mode = u.mode === "guess" ? "flip" : "guess"; u.qopen = false; u.pick = null; render(); }); gs.disabled = !myTurn;
      var au = btn(u.auto ? "on" : "", "🪄 Auto", function () { u.auto = !u.auto; render(); }); au.title = "Grise automatiquement les cartes éliminées par les réponses";
      acts.appendChild(ask); acts.appendChild(gs); acts.appendChild(au);

      if (u.qopen && myTurn) {
        var qp = el("div", "card qpanel"); c.appendChild(qp);
        qp.appendChild(el("p", "hint", "Choisis une question : la réponse est donnée tout de suite, puis c'est au tour de l'adversaire."));
        var seg = el("div", "chips"); qp.appendChild(seg);
        CATS.forEach(function (ct) {
          if (!st.questions.some(function (q) { return q.cat === ct[0]; })) return;
          var b = el("button", "chip" + (u.qcat === ct[0] ? " on" : ""), ct[1]); b.type = "button"; b.onclick = function () { u.qcat = ct[0]; render(); }; seg.appendChild(b);
        });
        var used = {}; st.log.forEach(function (l) { if (l.by === "you" && l.kind === "ask") used[l.qid] = 1; });
        var ql = el("div", "qlist"); qp.appendChild(ql);
        st.questions.filter(function (q) { return q.cat === u.qcat; }).forEach(function (q) {
          var b = el("button", "q"); b.type = "button"; b.disabled = !!used[q.id] || S.busy;
          b.appendChild(el("span", "", q.text)); b.appendChild(el("small", "", used[q.id] ? "déjà posée" : q.yes.length + "/" + st.board.length));
          b.onclick = function () { u.qopen = false; act({ action: "ask", qid: q.id }); };
          ql.appendChild(b);
        });
      }
      if (u.mode === "guess" && myTurn) {
        if (u.pick && byId[u.pick]) {
          var cf = el("div", "conf"); c.appendChild(cf);
          cf.appendChild(el("span", "", "C'est " + byId[u.pick].name + " ? (mauvaise réponse = défaite)"));
          cf.appendChild(btn("red", "Valider", function () { var id = u.pick; u.mode = "flip"; u.pick = null; act({ action: "guess", id: id }); }));
          cf.appendChild(btn("", "Non", function () { u.pick = null; render(); }));
        } else c.appendChild(el("p", "hint", "🎯 Touche le Pokémon que tu penses être celui de ton adversaire."));
      }
    }

    // Plateau
    var dim = !done && u.auto ? autoDim(st) : {};
    var board = el("div", "board"); c.appendChild(board);
    st.board.forEach(function (m) {
      var cd = el("button", "c"); cd.type = "button"; cd.title = m.name;
      if (!done && (S.flips[m.id] || dim[m.id])) cd.className += " down";
      if (!done && u.pick === m.id) cd.className += " pick";
      if (done && m.id === st.secret) cd.className += " mine";
      if (done && m.id === st.oppSecret) cd.className += " theirs";
      var im = el("img"); im.alt = ""; im.loading = "lazy"; im.src = sprite(m.id); cd.appendChild(im);
      cd.appendChild(el("div", "n", m.name));
      var t = el("div", "t"); m.types.forEach(function (ty) { var d = el("i"); d.style.background = TYPE_COL[ty] || "#999"; t.appendChild(d); }); cd.appendChild(t);
      cd.onclick = function () {
        if (done) return;
        if (u.mode === "guess" && myTurn) { u.pick = m.id; render(); return; }
        if (S.flips[m.id]) delete S.flips[m.id]; else S.flips[m.id] = 1;
        saveFlips(); render();
      };
      board.appendChild(cd);
    });

    // Historique
    if (st.log.length) {
      var lc = el("div", "card"); lc.style.marginTop = "12px"; c.appendChild(lc);
      lc.appendChild(el("h2", "", "📜 Historique")).style.fontSize = "16px";
      var ul = el("ul", "log"); lc.appendChild(ul);
      st.log.slice().reverse().forEach(function (l) {
        var li = el("li", l.by === "you" ? "me" : "opp");
        var who = l.by === "you" ? "Toi" : st.opp.name;
        li.textContent = l.kind === "ask" ? who + " : " + l.text + " → " + (l.ans ? "✅ Oui" : "❌ Non")
          : who + " a deviné " + l.text + " → " + (l.ok ? "✅ Bravo !" : "❌ Raté");
        ul.appendChild(li);
      });
    }
    if (!done) {
      var q = el("div", "card"); c.appendChild(q);
      var qb = btn("full", u.quit ? "Sûr ? Tu perds la manche — confirmer" : "🚪 Abandonner", function () {
        if (!u.quit) { u.quit = true; render(); return; }
        u.quit = false; act({ action: "leave" }, function () { saveSess(null); S.sess = null; S.st = null; });
      });
      q.appendChild(qb);
      if (S.err) q.appendChild(el("div", "err", S.err));
    }
  }

  function render() {
    if (!S.wrap) return;
    var w = S.wrap, y = window.scrollY; w.textContent = "";
    var st = S.st;
    if (!S.sess) lobby(w);
    else if (!st) w.appendChild(el("div", "card", "Chargement…"));
    else if (st.phase === "wait" || !st.opp) waiting(w);
    else game(w);
    try { window.scrollTo(0, y); } catch (e) {}
  }

  var mounted = false;
  function mount(host) {
    if (mounted) return; mounted = true;
    var root = host.attachShadow ? (host.shadowRoot || host.attachShadow({ mode: "open" })) : host;
    var style = el("style"); style.textContent = CSS; root.appendChild(style);
    var wrap = el("div", "wrap"); root.appendChild(wrap);
    S.wrap = wrap; S.host = host;
    function syncTheme() { host.classList.toggle("dark", document.documentElement.getAttribute("data-theme") === "dark"); }
    new MutationObserver(syncTheme).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    syncTheme();
    S.sess = loadSess();
    render();
    if (S.sess) poll(true);
    S.timer = setInterval(function () { if (S.sess && !document.hidden && host.offsetParent !== null) poll(false); }, POLL_MS);
  }
  window.QuiEstTab = { mount: mount };
})();
