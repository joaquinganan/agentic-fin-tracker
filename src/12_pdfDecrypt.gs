/**
 * PASSWORD-PROTECTED PDFs — v1.1.97
 *
 * Opens a bank statement that asks for a password (the cédula, in BDI's and Popular's), inside Apps Script and with no
 * service: PDF's "Standard security handler", in plain JavaScript. Three kinds, all from real statements: RC4 40 bits
 * (Popular), RC4 128 bits (BDI's card) and AES-256 (BDI's accounts); AES-128, the one in between, is here too.
 * Only the streams are decrypted (the text is there); pictures are skipped.
 *
 * The password is kept in the USER properties: only the Google account that saved it can read it — the script
 * properties (where the IBKR token is) can be read by anyone who can edit the sheet. It is never written to a sheet,
 * the log or an email, and the Wizard never gets it back (only whether there is one).
 */
const PDF_PASSWORD_PROPERTY = 'PDF_STATEMENT_PASSWORD';
const PDF_PASSWORD_HELP = '📊 Tracker › Setup Wizard › Password of your PDF statements';

function pdfPassword() {
  try { return String(PropertiesService.getUserProperties().getProperty(PDF_PASSWORD_PROPERTY) || ''); } catch (error) { return ''; }
}

/** What the Wizard sends: { value } to save it, { remove: true } to delete it; anything else keeps what is saved. */
function savePdfPassword(input) {
  const value = String(input && input.value || '').trim(), remove = !!(input && input.remove);
  if (!value && !remove) return;
  const props = PropertiesService.getUserProperties();
  if (remove) props.deleteProperty(PDF_PASSWORD_PROPERTY); else props.setProperty(PDF_PASSWORD_PROPERTY, value);
}

/* ---------- hashes ---------- */
function pdfBytes(latin1) { const b = new Uint8Array(latin1.length); for (let i = 0; i < b.length; i++) b[i] = latin1.charCodeAt(i) & 255; return b; }
function pdfConcat(list) {
  const out = new Uint8Array(list.reduce((n, b) => n + b.length, 0));
  let at = 0;
  list.forEach(b => { out.set(b, at); at += b.length; });
  return out;
}
/** A message padded to whole blocks: 0x80, zeros and its length in bits (little or big endian). */
function pdfHashPad(msg, block, lengthBytes, little) {
  const total = Math.ceil((msg.length + 1 + lengthBytes) / block) * block, out = new Uint8Array(total);
  out.set(msg); out[msg.length] = 0x80;
  let bits = msg.length * 8;
  for (let i = 0; i < 6; i++) { out[little ? total - 8 + i : total - 1 - i] = bits % 256; bits = Math.floor(bits / 256); }
  return out;
}

const PDF_MD5_SHIFTS = [[7, 12, 17, 22], [5, 9, 14, 20], [4, 11, 16, 23], [6, 10, 15, 21]];
function pdfMd5(msg) {
  const p = pdfHashPad(msg, 64, 8, true), h = [0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476], w = new Int32Array(16);
  for (let off = 0; off < p.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = p[off + 4 * i] | p[off + 4 * i + 1] << 8 | p[off + 4 * i + 2] << 16 | p[off + 4 * i + 3] << 24;
    let a = h[0], b = h[1], c = h[2], d = h[3];
    for (let i = 0; i < 64; i++) {
      const r = i >> 4;
      const f = r === 0 ? (b & c) | (~b & d) : r === 1 ? (d & b) | (~d & c) : r === 2 ? b ^ c ^ d : c ^ (b | ~d);
      const g = r === 0 ? i : r === 1 ? (5 * i + 1) % 16 : r === 2 ? (3 * i + 5) % 16 : (7 * i) % 16;
      const x = (a + f + (Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0) + w[g]) | 0, s = PDF_MD5_SHIFTS[r][i % 4];
      a = d; d = c; c = b; b = (b + (x << s | x >>> (32 - s))) | 0;
    }
    h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
  }
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) out[i] = h[i >> 2] >>> (8 * (i % 4));
  return out;
}

/** SHA-2's constants are the fractions of the primes' roots: worked out once, as [high, low] 32-bit halves. */
let pdfShaCache = null;
function pdfShaConstants() {
  if (pdfShaCache) return pdfShaCache;
  const primes = [];
  for (let n = 2; primes.length < 80; n++) if (primes.every(p => n % p)) primes.push(n);
  const root = (prime, k) => {   // floor(prime^(1/k) · 2^64), its low 64 bits
    const target = BigInt(prime) << BigInt(64 * k);
    let lo = BigInt(0), hi = BigInt(1) << BigInt(70);
    while (hi - lo > BigInt(1)) { const mid = (lo + hi) >> BigInt(1); if ((k === 2 ? mid * mid : mid * mid * mid) <= target) lo = mid; else hi = mid; }
    return [Number((lo >> BigInt(32)) & BigInt(0xffffffff)) | 0, Number(lo & BigInt(0xffffffff)) | 0];
  };
  pdfShaCache = { k: primes.map(p => root(p, 3)), iv: primes.slice(0, 16).map(p => root(p, 2)) };
  return pdfShaCache;
}

function pdfSha256(msg) {
  const c = pdfShaConstants(), p = pdfHashPad(msg, 64, 8, false), h = c.iv.slice(0, 8).map(x => x[0]), w = new Int32Array(64);
  const rot = (x, n) => x >>> n | x << (32 - n);
  for (let off = 0; off < p.length; off += 64) {
    for (let i = 0; i < 64; i++) {
      if (i < 16) { w[i] = p[off + 4 * i] << 24 | p[off + 4 * i + 1] << 16 | p[off + 4 * i + 2] << 8 | p[off + 4 * i + 3]; continue; }
      const x = w[i - 15], y = w[i - 2];
      w[i] = w[i - 16] + (rot(x, 7) ^ rot(x, 18) ^ x >>> 3) + w[i - 7] + (rot(y, 17) ^ rot(y, 19) ^ y >>> 10);
    }
    const v = h.slice();
    for (let i = 0; i < 64; i++) {
      const t1 = v[7] + (rot(v[4], 6) ^ rot(v[4], 11) ^ rot(v[4], 25)) + ((v[4] & v[5]) ^ (~v[4] & v[6])) + c.k[i][0] + w[i] | 0;
      const t2 = (rot(v[0], 2) ^ rot(v[0], 13) ^ rot(v[0], 22)) + ((v[0] & v[1]) ^ (v[0] & v[2]) ^ (v[1] & v[2])) | 0;
      v.pop(); v.unshift(t1 + t2 | 0); v[4] = v[4] + t1 | 0;
    }
    for (let i = 0; i < 8; i++) h[i] = h[i] + v[i] | 0;
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = h[i >> 2] >>> (24 - 8 * (i % 4));
  return out;
}

/** SHA-512, or SHA-384 (other initial values, 48 bytes) — 64-bit sums on pairs of 32-bit halves. */
function pdfSha512(msg, is384) {
  const c = pdfShaConstants(), p = pdfHashPad(msg, 128, 16, false), iv = is384 ? c.iv.slice(8, 16) : c.iv.slice(0, 8);
  const hh = new Int32Array(8), hl = new Int32Array(8), wh = new Int32Array(80), wl = new Int32Array(80);
  iv.forEach((x, i) => { hh[i] = x[0]; hl[i] = x[1]; });
  const rh = (h, l, n) => n < 32 ? h >>> n | l << (32 - n) : l >>> (n - 32) | h << (64 - n);   // the high half, rotated right n
  const vh = new Int32Array(8), vl = new Int32Array(8);
  for (let off = 0; off < p.length; off += 128) {
    for (let i = 0; i < 80; i++) {
      if (i < 16) {
        const o = off + 8 * i;
        wh[i] = p[o] << 24 | p[o + 1] << 16 | p[o + 2] << 8 | p[o + 3]; wl[i] = p[o + 4] << 24 | p[o + 5] << 16 | p[o + 6] << 8 | p[o + 7];
        continue;
      }
      const ah = wh[i - 15], al = wl[i - 15], bh = wh[i - 2], bl = wl[i - 2];
      const s0h = rh(ah, al, 1) ^ rh(ah, al, 8) ^ ah >>> 7, s0l = rh(al, ah, 1) ^ rh(al, ah, 8) ^ (al >>> 7 | ah << 25);
      const s1h = rh(bh, bl, 19) ^ rh(bh, bl, 61) ^ bh >>> 6, s1l = rh(bl, bh, 19) ^ rh(bl, bh, 61) ^ (bl >>> 6 | bh << 26);
      const lo = (wl[i - 16] >>> 0) + (s0l >>> 0) + (wl[i - 7] >>> 0) + (s1l >>> 0);
      wl[i] = lo; wh[i] = wh[i - 16] + s0h + wh[i - 7] + s1h + Math.floor(lo / 4294967296);
    }
    vh.set(hh); vl.set(hl);
    for (let i = 0; i < 80; i++) {
      const eh = vh[4], el = vl[4], ah = vh[0], al = vl[0];
      const lo1 = (vl[7] >>> 0) + ((rh(el, eh, 14) ^ rh(el, eh, 18) ^ rh(el, eh, 41)) >>> 0) + (((el & vl[5]) ^ (~el & vl[6])) >>> 0) +
        (c.k[i][1] >>> 0) + (wl[i] >>> 0);
      const hi1 = vh[7] + (rh(eh, el, 14) ^ rh(eh, el, 18) ^ rh(eh, el, 41)) + ((eh & vh[5]) ^ (~eh & vh[6])) + c.k[i][0] + wh[i] +
        Math.floor(lo1 / 4294967296) | 0;
      const lo2 = ((rh(al, ah, 28) ^ rh(al, ah, 34) ^ rh(al, ah, 39)) >>> 0) + (((al & vl[1]) ^ (al & vl[2]) ^ (vl[1] & vl[2])) >>> 0);
      const hi2 = (rh(ah, al, 28) ^ rh(ah, al, 34) ^ rh(ah, al, 39)) + ((ah & vh[1]) ^ (ah & vh[2]) ^ (vh[1] & vh[2])) + Math.floor(lo2 / 4294967296) | 0;
      for (let k = 7; k > 0; k--) { vh[k] = vh[k - 1]; vl[k] = vl[k - 1]; }
      const t1 = lo1 | 0, t2 = lo2 | 0, e = (vl[4] >>> 0) + (t1 >>> 0), a = (t1 >>> 0) + (t2 >>> 0);
      vl[4] = e; vh[4] = vh[4] + hi1 + Math.floor(e / 4294967296);
      vl[0] = a; vh[0] = hi1 + hi2 + Math.floor(a / 4294967296);
    }
    for (let i = 0; i < 8; i++) { const lo = (hl[i] >>> 0) + (vl[i] >>> 0); hl[i] = lo; hh[i] = hh[i] + vh[i] + Math.floor(lo / 4294967296); }
  }
  const out = new Uint8Array(is384 ? 48 : 64);
  for (let i = 0; i < out.length; i++) out[i] = (i % 8 < 4 ? hh : hl)[i >> 3] >>> (24 - 8 * (i % 4));
  return out;
}

/* ---------- ciphers ---------- */
function pdfRc4(key, data) {
  const s = new Uint8Array(256), out = new Uint8Array(data.length);
  for (let i = 0; i < 256; i++) s[i] = i;
  for (let i = 0, j = 0; i < 256; i++) { j = (j + s[i] + key[i % key.length]) & 255; const t = s[i]; s[i] = s[j]; s[j] = t; }
  for (let n = 0, i = 0, j = 0; n < data.length; n++) {
    i = (i + 1) & 255; j = (j + s[i]) & 255; const t = s[i]; s[i] = s[j]; s[j] = t;
    out[n] = data[n] ^ s[(s[i] + s[j]) & 255];
  }
  return out;
}

let pdfAesCache = null;
function pdfAesTables() {
  if (pdfAesCache) return pdfAesCache;
  const sbox = new Uint8Array(256), inv = new Uint8Array(256), exp = new Uint8Array(510), log = new Uint8Array(256);
  for (let i = 0, x = 1; i < 255; i++) { exp[i] = exp[i + 255] = x; log[x] = i; x ^= (x << 1) ^ (x & 128 ? 0x11b : 0); }   // powers of 3
  for (let i = 0; i < 256; i++) {
    const q = i ? exp[255 - log[i]] : 0;
    sbox[i] = 0x63 ^ q ^ (q << 1 | q >> 7) ^ (q << 2 | q >> 6) ^ (q << 3 | q >> 5) ^ (q << 4 | q >> 4);
    inv[sbox[i]] = i;
  }
  const times = n => { const t = new Uint8Array(256); for (let i = 1; i < 256; i++) t[i] = exp[log[i] + log[n]]; return t; };
  pdfAesCache = { sbox: sbox, inv: inv, m2: times(2), m3: times(3), m9: times(9), m11: times(11), m13: times(13), m14: times(14) };
  return pdfAesCache;
}

function pdfAesKey(key) {
  const T = pdfAesTables(), nk = key.length / 4, rounds = nk + 6, w = new Uint8Array(16 * (rounds + 1));
  w.set(key);
  for (let i = nk, rcon = 1; i < 4 * (rounds + 1); i++) {
    let t = [w[4 * i - 4], w[4 * i - 3], w[4 * i - 2], w[4 * i - 1]];
    if (i % nk === 0) { t = [T.sbox[t[1]] ^ rcon, T.sbox[t[2]], T.sbox[t[3]], T.sbox[t[0]]]; rcon = T.m2[rcon]; }
    else if (nk > 6 && i % nk === 4) t = t.map(x => T.sbox[x]);
    for (let k = 0; k < 4; k++) w[4 * i + k] = w[4 * (i - nk) + k] ^ t[k];
  }
  return { w: w, rounds: rounds };
}

/** AES in CBC over whole blocks, without padding. */
function pdfAesCbc(key, iv, data, decrypt) {
  const T = pdfAesTables(), ks = pdfAesKey(key), w = ks.w, n = data.length - data.length % 16, out = new Uint8Array(n);
  const s = new Uint8Array(16), t = new Uint8Array(16), prev = new Uint8Array(iv);
  for (let off = 0; off < n; off += 16) {
    if (!decrypt) {
      for (let i = 0; i < 16; i++) s[i] = data[off + i] ^ prev[i] ^ w[i];
      for (let r = 1; r <= ks.rounds; r++) {
        for (let i = 0; i < 16; i++) t[i] = T.sbox[s[(i + 4 * (i % 4)) % 16]];   // SubBytes + ShiftRows
        for (let c = 0; c < 16; c += 4) {
          const a = t[c], b = t[c + 1], d = t[c + 2], e = t[c + 3], last = r === ks.rounds;
          s[c] = (last ? a : T.m2[a] ^ T.m3[b] ^ d ^ e) ^ w[16 * r + c];
          s[c + 1] = (last ? b : a ^ T.m2[b] ^ T.m3[d] ^ e) ^ w[16 * r + c + 1];
          s[c + 2] = (last ? d : a ^ b ^ T.m2[d] ^ T.m3[e]) ^ w[16 * r + c + 2];
          s[c + 3] = (last ? e : T.m3[a] ^ b ^ d ^ T.m2[e]) ^ w[16 * r + c + 3];
        }
      }
      for (let i = 0; i < 16; i++) out[off + i] = prev[i] = s[i];
      continue;
    }
    for (let i = 0; i < 16; i++) s[i] = data[off + i] ^ w[16 * ks.rounds + i];
    for (let r = ks.rounds - 1; r >= 0; r--) {
      for (let i = 0; i < 16; i++) t[(i + 4 * (i % 4)) % 16] = T.inv[s[i]];
      for (let i = 0; i < 16; i++) t[i] ^= w[16 * r + i];
      if (!r) { s.set(t); break; }
      for (let c = 0; c < 16; c += 4) {
        const a = t[c], b = t[c + 1], d = t[c + 2], e = t[c + 3];
        s[c] = T.m14[a] ^ T.m11[b] ^ T.m13[d] ^ T.m9[e]; s[c + 1] = T.m9[a] ^ T.m14[b] ^ T.m11[d] ^ T.m13[e];
        s[c + 2] = T.m13[a] ^ T.m9[b] ^ T.m14[d] ^ T.m11[e]; s[c + 3] = T.m11[a] ^ T.m13[b] ^ T.m9[d] ^ T.m14[e];
      }
    }
    for (let i = 0; i < 16; i++) { out[off + i] = s[i] ^ prev[i]; prev[i] = data[off + i]; }
  }
  return out;
}

/** A stream encrypted with AES: 16 bytes of IV, then the data with its padding. */
function pdfAesStream(key, data) {
  if (data.length < 32) return new Uint8Array(0);
  const out = pdfAesCbc(key, data.subarray(0, 16), data.subarray(16), true), pad = out[out.length - 1];
  return pad >= 1 && pad <= 16 ? out.slice(0, out.length - pad) : out;
}

/* ---------- the Standard security handler ---------- */
const PDF_PASSWORD_PAD = [0x28, 0xBF, 0x4E, 0x5E, 0x4E, 0x75, 0x8A, 0x41, 0x64, 0x00, 0x4E, 0x56, 0xFF, 0xFA, 0x01, 0x08,
  0x2E, 0x2E, 0x00, 0xB6, 0xD0, 0x68, 0x3E, 0x80, 0x2F, 0x0C, 0xA9, 0xFE, 0x64, 0x53, 0x69, 0x7A];
function pdfSameBytes(a, b, n) { for (let i = 0; i < n; i++) if (a[i] !== b[i]) return false; return true; }

/** The hash of revision 6 (PDF 2.0, algorithm 2.B); revision 5 is its first step alone. */
function pdfHashR6(password, salt, revision, user) {
  const extra = user || new Uint8Array(0);   // the owner's password also hashes /U
  let k = pdfSha256(pdfConcat([password, salt, extra]));
  if (revision < 6) return k;
  for (let i = 0, last = 0; i < 64 || last > i - 32; i++) {
    const one = pdfConcat([password, k, extra]), k1 = new Uint8Array(one.length * 64);
    for (let r = 0; r < 64; r++) k1.set(one, r * one.length);
    const e = pdfAesCbc(k.subarray(0, 16), k.subarray(16, 32), k1, false);
    let mod = 0;
    for (let b = 0; b < 16; b++) mod += e[b];
    k = mod % 3 === 0 ? pdfSha256(e) : pdfSha512(e, mod % 3 === 1);
    last = e[e.length - 1];
  }
  return k.slice(0, 32);
}

/** The file's key for this password, or null when it isn't the password. `enc` is the /Encrypt dictionary. Pure. */
function pdfFileKey(enc, id, password) {
  const O = pdfBytes(enc.O.s), U = pdfBytes(enc.U.s), R = enc.R;
  if (enc.V >= 5) {
    const pass = pdfBytes(unescape(encodeURIComponent(password))).slice(0, 127);
    const u48 = U.slice(0, 48);
    // the owner's password opens it too, as in any PDF reader
    if (pdfSameBytes(pdfHashR6(pass, O.subarray(32, 40), R, u48), O, 32)) {
      return pdfAesCbc(pdfHashR6(pass, O.subarray(40, 48), R, u48), new Uint8Array(16), pdfBytes(enc.OE.s), true);
    }
    if (!pdfSameBytes(pdfHashR6(pass, U.subarray(32, 40), R), U, 32)) return null;
    return pdfAesCbc(pdfHashR6(pass, U.subarray(40, 48), R), new Uint8Array(16), pdfBytes(enc.UE.s), true);
  }
  const pad = pdfBytes(String.fromCharCode.apply(null, PDF_PASSWORD_PAD)), n = enc.V === 1 ? 5 : (enc.Length || 40) / 8;
  const P = enc.P | 0, parts = [pdfConcat([pdfBytes(password), pad]).slice(0, 32), O.slice(0, 32), Uint8Array.from([P, P >> 8, P >> 16, P >> 24]), id];
  if (R >= 4 && enc.EncryptMetadata === false) parts.push(Uint8Array.from([255, 255, 255, 255]));
  let key = pdfMd5(pdfConcat(parts)).slice(0, n);
  if (R >= 3) for (let i = 0; i < 50; i++) key = pdfMd5(key).slice(0, n);
  let check = R >= 3 ? pdfMd5(pdfConcat([pad, id])) : pad;
  check = pdfRc4(key, check);
  if (R >= 3) for (let i = 1; i < 20; i++) check = pdfRc4(key.map(b => b ^ i), check);
  return pdfSameBytes(check, U, R >= 3 ? 16 : 32) ? key : null;
}

/**
 * The PDF's decrypter — (data, object number, generation) → data — or an Error that says what to do. `text` is the file
 * as latin1 and `objs` its objects (pdfObjects, 09_pdfText.gs).
 */
function pdfDecrypter(text, objs, password) {
  // the newest trailer that names it: "/Encrypt 142 0 R" (or the dictionary itself) and the file's /ID
  const at = text.lastIndexOf('/Encrypt');
  const ref = pdfParseValue(text, at + '/Encrypt'.length).v;
  const enc = ref.ref !== undefined ? (objs[ref.ref] || {}).dict : ref;
  const idAt = text.lastIndexOf('/ID');
  const id = idAt === -1 ? null : pdfParseValue(text, idAt + 3).v;
  if (!enc || !enc.Filter || enc.Filter.n !== 'Standard' || !enc.O || !enc.U) throw new Error('the PDF is password-protected in a way this tracker cannot open');
  let cipher = 'RC4';
  if (enc.V >= 4) {
    const filter = enc.StmF && enc.CF && enc.CF[enc.StmF.n], cfm = filter && filter.CFM ? filter.CFM.n : 'None';
    cipher = { V2: 'RC4', AESV2: 'AES128', AESV3: 'AES256' }[cfm];
    if (cipher === 'RC4' || cipher === 'AES128') enc.Length = 128;
  }
  if (!cipher || [1, 2, 4, 5].indexOf(enc.V) === -1) throw new Error('the PDF is password-protected in a way this tracker cannot open (V' + enc.V + ')');
  if (!password) throw new Error('the PDF is password-protected — save its password in ' + PDF_PASSWORD_HELP + ' (banks use your cédula)');
  const idBytes = pdfBytes(Array.isArray(id) && id[0] && id[0].s || '');
  const digits = password.replace(/[\s-]/g, '');   // "001-1234567-8": the banks ask for it without dashes
  const key = pdfFileKey(enc, idBytes, digits) || (digits !== password ? pdfFileKey(enc, idBytes, password) : null);
  if (!key) throw new Error('the saved password does not open this PDF — check it in ' + PDF_PASSWORD_HELP);
  return (data, n, gen) => {
    if (cipher === 'AES256') return pdfAesStream(key, data);
    const salt = [n, n >> 8, n >> 16, gen, gen >> 8].concat(cipher === 'AES128' ? [0x73, 0x41, 0x6c, 0x54] : []);
    const k = pdfMd5(pdfConcat([key, Uint8Array.from(salt)])).slice(0, Math.min(16, key.length + 5));
    return cipher === 'AES128' ? pdfAesStream(k, data) : pdfRc4(k, data);
  };
}
