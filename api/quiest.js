// Fonction serverless Vercel : « Qui est-ce ? » en 1 contre 1.
// Deux joueurs partagent le MÊME plateau de 24 Pokémon. Chacun reçoit un Pokémon secret (différent) tiré dans ce plateau.
// À tour de rôle : poser une question Oui/Non (le serveur répond tout seul, honnêtement) OU tenter de deviner.
// Bonne réponse = victoire ; mauvaise réponse = défaite. Seul le serveur connaît les secrets (ils ne sont révélés qu'en fin de manche).
//
// Plateau « semblable » : on tire ~40 Pokémon au hasard, puis on bâtit le plateau autour de 4 thèmes aléatoires
// (2 types, 1 couleur, 1 génération) pour qu'il y ait toujours des familles de Pokémon proches, complété au hasard.
//
//   GET  /api/quiest?code=ABCDE&playerId=...   -> état de la partie vu par ce joueur
//   POST /api/quiest {action:'create', name, avatar, gens:[1..9]} -> { code, playerId }
//   POST /api/quiest {action:'join', code, name, avatar}          -> { code, playerId }
//   POST /api/quiest {action:'ask', code, playerId, qid}          -> { ok, ans }
//   POST /api/quiest {action:'guess', code, playerId, id}         -> { ok, correct }
//   POST /api/quiest {action:'rematch' | 'leave', code, playerId}
const Redis = require('ioredis');

const TTL = 60 * 60 * 6;
const BOARD_SIZE = 24, CANDIDATES = 40;
const META_HASH = 'qe:meta';
const GENERATION_RANGES = { 1: [1, 151], 2: [152, 251], 3: [252, 386], 4: [387, 493], 5: [494, 649], 6: [650, 721], 7: [722, 809], 8: [810, 905], 9: [906, 1025] };
const TYPES_FR = { normal: 'Normal', fire: 'Feu', water: 'Eau', electric: 'Électrik', grass: 'Plante', ice: 'Glace', fighting: 'Combat', poison: 'Poison', ground: 'Sol', flying: 'Vol', psychic: 'Psy', bug: 'Insecte', rock: 'Roche', ghost: 'Spectre', dragon: 'Dragon', dark: 'Ténèbres', steel: 'Acier', fairy: 'Fée' };
const COLORS_FR = { black: ['noire', 'noir'], blue: ['bleue', 'bleu'], brown: ['marron', 'marron'], gray: ['grise', 'gris'], green: ['verte', 'vert'], pink: ['rose', 'rose'], purple: ['violette', 'violet'], red: ['rouge', 'rouge'], white: ['blanche', 'blanc'], yellow: ['jaune', 'jaune'] };

let redisClient = null;
function getRedis() {
  if (!redisClient) {
    if (!process.env.REDIS_URL) throw new Error("Variable d'environnement REDIS_URL manquante");
    redisClient = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 3 });
  }
  return redisClient;
}
const rKey = c => `qe:r:${c}`, lockKey = c => `qe:lock:${c}`, seenKey = c => `qe:seen:${c}`;
const parse = raw => { try { return JSON.parse(raw); } catch (e) { return null; } };
const cleanCode = v => (v || '').toString().trim().toUpperCase();
const cleanName = v => (v || '').toString().replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);
const cleanAvatar = v => { const n = Number(v); return Number.isInteger(n) && n >= 1 && n <= 1025 ? n : null; };
const pick = a => a[Math.floor(Math.random() * a.length)];
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const genOf = id => { for (const g in GENERATION_RANGES) if (id >= GENERATION_RANGES[g][0] && id <= GENERATION_RANGES[g][1]) return Number(g); return 0; };
function genCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = ''; for (let i = 0; i < 5; i++) s += chars[Math.floor(Math.random() * chars.length)]; return s;
}

// ---------- Données Pokémon (PokeAPI, mises en cache dans Redis) ----------
async function fetchJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(7000) });
  if (!r.ok) throw new Error('PokeAPI ' + r.status);
  return r.json();
}
async function fetchMeta(id) {
  const [sp, pk] = await Promise.all([fetchJson('https://pokeapi.co/api/v2/pokemon-species/' + id), fetchJson('https://pokeapi.co/api/v2/pokemon/' + id)]);
  const fr = (sp.names || []).find(n => n.language && n.language.name === 'fr');
  return {
    id, name: fr ? fr.name : (sp.name || '#' + id),
    types: (pk.types || []).slice().sort((a, b) => a.slot - b.slot).map(t => t.type.name),
    color: (sp.color && sp.color.name) || '', gen: genOf(id),
    leg: !!(sp.is_legendary || sp.is_mythical), evo: !!sp.evolves_from_species,
    h: Math.round(pk.height) / 10, w: Math.round(pk.weight) / 10
  };
}
async function loadMetas(ids) {
  const r = getRedis();
  const cached = await r.hmget(META_HASH, ids.map(String));
  const out = {}, missing = [];
  ids.forEach((id, i) => { const m = cached[i] ? parse(cached[i]) : null; if (m) out[id] = m; else missing.push(id); });
  for (let i = 0; i < missing.length; i += 20) {
    await Promise.all(missing.slice(i, i + 20).map(async id => {
      try { const m = await fetchMeta(id); out[id] = m; await r.hset(META_HASH, String(id), JSON.stringify(m)); } catch (e) { /* on ignore ce Pokémon */ }
    }));
  }
  return out;
}

// ---------- Plateau ----------
async function buildBoard(gens) {
  let pool = [];
  gens.forEach(g => { const rg = GENERATION_RANGES[g]; for (let i = rg[0]; i <= rg[1]; i++) pool.push(i); });
  const ids = shuffle(pool).slice(0, CANDIDATES);
  const metas = await loadMetas(ids);
  const list = ids.map(i => metas[i]).filter(Boolean);
  if (list.length < BOARD_SIZE) throw new Error('Impossible de charger assez de Pokémon (PokeAPI). Réessaie.');

  const themes = [];
  const t1 = pick(pick(list).types);
  themes.push(m => m.types.includes(t1));
  let t2 = t1; for (let i = 0; i < 10 && t2 === t1; i++) t2 = pick(pick(list).types);
  if (t2 !== t1) themes.push(m => m.types.includes(t2));
  const col = pick(list).color; themes.push(m => m.color === col);
  const gen = pick(list).gen; themes.push(m => m.gen === gen);

  const chosen = new Map();
  themes.forEach(th => shuffle(list.filter(th)).slice(0, 5).forEach(m => { if (chosen.size < BOARD_SIZE) chosen.set(m.id, m); }));
  shuffle(list).forEach(m => { if (chosen.size < BOARD_SIZE) chosen.set(m.id, m); });
  return shuffle([...chosen.values()]);
}

// Questions pertinentes pour CE plateau (au moins un « oui » et un « non »). `yes` = ids du plateau qui répondent « oui ».
function buildQuestions(board) {
  const defs = [];
  Object.keys(TYPES_FR).forEach(t => defs.push({ id: 'type_' + t, cat: 'type', text: 'Est-il de type ' + TYPES_FR[t] + ' ?', f: m => m.types.includes(t) }));
  defs.push({ id: 'double', cat: 'type', text: 'A-t-il deux types ?', f: m => m.types.length === 2 });
  Object.keys(COLORS_FR).forEach(c => defs.push({ id: 'color_' + c, cat: 'color', text: 'Est-il principalement de couleur ' + COLORS_FR[c][0] + ' ?', f: m => m.color === c }));
  for (let g = 1; g <= 9; g++) defs.push({ id: 'gen_' + g, cat: 'gen', text: 'Vient-il de la génération ' + g + ' ?', f: m => m.gen === g });
  defs.push({ id: 'leg', cat: 'misc', text: 'Est-il légendaire ou fabuleux ?', f: m => m.leg });
  defs.push({ id: 'evo', cat: 'misc', text: 'Est-ce une évolution (et non une forme de base) ?', f: m => m.evo });
  defs.push({ id: 'tall', cat: 'misc', text: 'Mesure-t-il 1 m ou plus ?', f: m => m.h >= 1 });
  defs.push({ id: 'heavy', cat: 'misc', text: 'Pèse-t-il 50 kg ou plus ?', f: m => m.w >= 50 });
  defs.push({ id: 'longname', cat: 'misc', text: 'Son nom a-t-il plus de 8 lettres ?', f: m => m.name.length > 8 });
  return defs.map(d => ({ id: d.id, cat: d.cat, text: d.text, yes: board.filter(d.f).map(m => m.id) }))
    .filter(q => q.yes.length >= 1 && q.yes.length < board.length);
}

async function deal(room, gens) {
  room.board = await buildBoard(gens);
  room.questions = buildQuestions(room.board);
}
function startRound(room, firstId) {
  const ids = room.order;
  const a = pick(room.board).id;
  let b = a; while (b === a) b = pick(room.board).id;
  room.players[ids[0]].secret = a; room.players[ids[1]].secret = b;
  room.phase = 'play'; room.turn = firstId; room.log = []; room.winner = null; room.reason = ''; room.seq++;
}

// ---------- Vue envoyée au client ----------
function view(room, pid, seen, now) {
  const me = room.players[pid];
  const oppId = room.order.find(i => i !== pid);
  const opp = oppId ? room.players[oppId] : null;
  const done = room.phase === 'done', started = room.phase !== 'wait';
  const who = id => (id === pid ? 'you' : 'opp');
  const byId = {}; room.board.forEach(m => { byId[m.id] = m; });
  return {
    code: room.code, phase: room.phase, rounds: room.rounds, seq: room.seq, now,
    you: { name: me.name, avatar: me.avatar, score: me.score || 0 },
    opp: opp ? { name: opp.name, avatar: opp.avatar, score: opp.score || 0, online: !!seen[oppId] && now - Number(seen[oppId]) < 15000, left: !!opp.left } : null,
    turn: room.phase === 'play' ? who(room.turn) : null,
    board: started ? room.board : [], questions: started ? room.questions : [],
    secret: started ? me.secret : null, oppSecret: done && opp ? opp.secret : null,
    log: room.log.map(l => l.kind === 'ask'
      ? { by: who(l.by), kind: 'ask', qid: l.qid, text: l.text, ans: l.ans }
      : { by: who(l.by), kind: 'guess', gid: l.gid, text: byId[l.gid] ? byId[l.gid].name : '?', ok: l.ok }),
    winner: done ? who(room.winner) : null, reason: done ? room.reason : ''
  };
}

async function getRoom(code) { const raw = await getRedis().get(rKey(code)); return raw ? JSON.parse(raw) : null; }
async function saveRoom(code, room) { await getRedis().set(rKey(code), JSON.stringify(room), 'EX', TTL); }
async function withLock(code, fn) {
  const r = getRedis(), token = Math.random().toString(36).slice(2);
  let got = false;
  for (let i = 0; i < 20 && !got; i++) {
    got = (await r.set(lockKey(code), token, 'PX', 4000, 'NX')) === 'OK';
    if (!got) await new Promise(ok => setTimeout(ok, 100));
  }
  if (!got) throw new Error('Partie occupée, réessaie');
  try { return await fn(); }
  finally { try { if ((await r.get(lockKey(code))) === token) await r.del(lockKey(code)); } catch (e) {} }
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') { res.status(200).end(); return; }

  try {
    const r = getRedis();

    if (req.method === 'GET') {
      const code = cleanCode(req.query && req.query.code);
      const playerId = ((req.query && req.query.playerId) || '').toString();
      if (!code) { res.status(400).json({ error: 'Code manquant' }); return; }
      const room = await getRoom(code);
      if (!room) { res.status(404).json({ error: 'Partie introuvable ou expirée' }); return; }
      if (!room.players[playerId] || room.players[playerId].left) { res.status(403).json({ error: 'Tu ne fais plus partie de cette partie' }); return; }
      const now = Date.now();
      await r.hset(seenKey(code), playerId, now); await r.expire(seenKey(code), TTL);
      res.status(200).json(view(room, playerId, await r.hgetall(seenKey(code)), now));
      return;
    }
    if (req.method !== 'POST') { res.status(405).json({ error: 'Méthode non autorisée' }); return; }

    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
    body = body || {};
    const action = (body.action || '').toString();

    if (action === 'create') {
      const name = cleanName(body.name);
      if (!name) { res.status(400).json({ error: 'Pseudo manquant' }); return; }
      let gens = (Array.isArray(body.gens) ? body.gens : []).map(Number).filter(g => GENERATION_RANGES[g]);
      gens = [...new Set(gens)]; if (!gens.length) gens = [1, 2, 3, 4, 5, 6, 7, 8, 9];
      let code = genCode();
      for (let i = 0; i < 5 && (await r.exists(rKey(code))); i++) code = genCode();
      const playerId = 'q_' + Math.random().toString(36).slice(2, 10);
      const room = { code, phase: 'wait', rounds: 1, seq: 1, gens, order: [playerId], board: [], questions: [], log: [], turn: null, winner: null, reason: '',
        players: { [playerId]: { name, avatar: cleanAvatar(body.avatar), secret: null, score: 0 } } };
      await deal(room, gens);
      await saveRoom(code, room);
      res.status(200).json({ code, playerId });
      return;
    }

    const code = cleanCode(body.code);
    if (!code) { res.status(400).json({ error: 'Code manquant' }); return; }

    if (action === 'join') {
      const name = cleanName(body.name);
      if (!name) { res.status(400).json({ error: 'Pseudo manquant' }); return; }
      const out = await withLock(code, async () => {
        const room = await getRoom(code);
        if (!room) return { status: 404, body: { error: 'Partie introuvable' } };
        if (room.phase !== 'wait' || room.order.length >= 2) return { status: 409, body: { error: 'Cette partie est déjà complète' } };
        const playerId = 'q_' + Math.random().toString(36).slice(2, 10);
        room.players[playerId] = { name, avatar: cleanAvatar(body.avatar), secret: null, score: 0 };
        room.order.push(playerId);
        startRound(room, pick(room.order));
        await saveRoom(code, room);
        return { status: 200, body: { code, playerId } };
      });
      res.status(out.status).json(out.body);
      return;
    }

    const playerId = (body.playerId || '').toString();

    // La revanche demande un nouveau plateau : on le prépare avant de prendre le verrou (le chargement peut être long).
    let fresh = null;
    if (action === 'rematch') {
      const pre = await getRoom(code);
      if (pre && pre.players[playerId] && pre.phase === 'done') { fresh = { gens: pre.gens }; await deal(fresh, pre.gens); }
    }

    const out = await withLock(code, async () => {
      const room = await getRoom(code);
      if (!room || !room.players[playerId] || room.players[playerId].left) return { status: 404, body: { error: 'Partie introuvable' } };
      const oppId = room.order.find(i => i !== playerId);

      if (action === 'leave') {
        room.players[playerId].left = true;
        if (room.phase === 'play') { room.phase = 'done'; room.winner = oppId; room.reason = 'left'; if (oppId) room.players[oppId].score++; room.seq++; }
        else if (room.phase === 'wait') room.seq++;
        if (!oppId || room.players[oppId].left) { await r.del(rKey(code), seenKey(code)); return { status: 200, body: { ok: true } }; }
        room.seq++;
        await saveRoom(code, room);
        return { status: 200, body: { ok: true } };
      }

      if (action === 'rematch') {
        if (room.phase !== 'done') return { status: 409, body: { error: 'Aucune manche terminée' } };
        if (!oppId || room.players[oppId].left) return { status: 409, body: { error: "L'adversaire a quitté la partie" } };
        if (!fresh) return { status: 500, body: { error: 'Plateau indisponible, réessaie' } };
        room.board = fresh.board; room.questions = fresh.questions; room.rounds++;
        startRound(room, room.winner === playerId ? oppId : playerId); // le perdant commence
        await saveRoom(code, room);
        return { status: 200, body: { ok: true } };
      }

      if (action === 'ask' || action === 'guess') {
        if (room.phase !== 'play') return { status: 409, body: { error: 'Aucune manche en cours' } };
        if (room.turn !== playerId) return { status: 409, body: { error: "Ce n'est pas ton tour" } };
        const opp = room.players[oppId];
        if (action === 'ask') {
          const q = room.questions.find(x => x.id === (body.qid || '').toString());
          if (!q) return { status: 400, body: { error: 'Question inconnue' } };
          if (room.log.some(l => l.kind === 'ask' && l.by === playerId && l.qid === q.id)) return { status: 409, body: { error: 'Tu as déjà posé cette question' } };
          const ans = q.yes.includes(opp.secret);
          room.log.push({ kind: 'ask', by: playerId, qid: q.id, text: q.text, ans });
          room.turn = oppId; room.seq++;
          await saveRoom(code, room);
          return { status: 200, body: { ok: true, ans } };
        }
        const gid = Number(body.id);
        if (!room.board.some(m => m.id === gid)) return { status: 400, body: { error: 'Pokémon hors plateau' } };
        const ok = gid === opp.secret;
        room.log.push({ kind: 'guess', by: playerId, gid, ok });
        room.phase = 'done'; room.winner = ok ? playerId : oppId; room.reason = ok ? 'guess' : 'wrong';
        room.players[room.winner].score = (room.players[room.winner].score || 0) + 1; room.seq++;
        await saveRoom(code, room);
        return { status: 200, body: { ok: true, correct: ok } };
      }
      return { status: 400, body: { error: 'Action inconnue' } };
    });
    res.status(out.status).json(out.body);
  } catch (e) {
    res.status(500).json({ error: e && e.message ? e.message : 'Erreur serveur' });
  }
};
