"use strict";

/**
 * Subtitle cue: { start, end, text } — times in seconds (float).
 * Core parsing/serialising for SRT and WebVTT plus cue timing operations.
 * Zero dependencies.
 */

/** @param {number} sec seconds, float */
function formatSrtTime(sec) {
  const ms = Math.round(sec * 1000);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const milli = ms % 1000;
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return `${p(h)}:${p(m)}:${p(s)},${p(milli, 3)}`;
}

function formatVttTime(sec) {
  const ms = Math.round(sec * 1000);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const milli = ms % 1000;
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return `${p(h)}:${p(m)}:${p(s)}.${p(milli, 3)}`;
}

// One timestamp: "HH:MM:SS,mmm" / "HH:MM:SS.mmm" or hour-less "MM:SS,mmm" /
// "MM:SS.mmm". Hours may have any number of digits (100:00:01.000 for long
// recordings). Each side of "-->" is matched independently, so a cue may mix
// hour-less and hour forms.
const TIMESTAMP = String.raw`(\d+):(\d{2})(?::(\d{2}))?[,.](\d{1,3})`;
const TIME_RE = new RegExp(`${TIMESTAMP}\\s*-->\\s*${TIMESTAMP}`);

/** Seconds for the timestamp whose capture groups start at `offset` in `m`. */
function tsSeconds(m, offset) {
  const first = Number(m[offset]);
  const second = Number(m[offset + 1]);
  const hasHours = m[offset + 2] !== undefined;
  const h = hasHours ? first : 0;
  const min = hasHours ? second : first;
  const sec = hasHours ? Number(m[offset + 2]) : second;
  return h * 3600 + min * 60 + sec + Number(m[offset + 3].padEnd(3, "0")) / 1000;
}

/** Parse SRT or VTT text into cues: [{start, end, text}] */
function parseSubtitles(raw) {
  const text = String(raw || "").replace(/\r\n/g, "\n").replace(/^\uFEFF/, "");
  const cues = [];
  // split into blocks separated by blank lines
  const blocks = text.split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split("\n").map((l) => l.trim()).filter((l) => l.length > 0);
    if (lines.length === 0) continue;
    const timeIdx = lines.findIndex((l) => TIME_RE.test(l));
    if (timeIdx === -1) continue; // header ("WEBVTT...") or junk
    const m = lines[timeIdx].match(TIME_RE);
    if (!m) continue;
    const start = tsSeconds(m, 1);
    const end = tsSeconds(m, 5);
    const body = lines.slice(timeIdx + 1).join("\n").trim();
    if (!body) continue;
    cues.push({ start, end, text: body });
  }
  cues.sort((a, b) => a.start - b.start || a.end - b.end);
  return cues;
}

/** Detect format from raw text (for export hints) */
function detectFormat(raw) {
  const s = String(raw || "").trim();
  if (/^WEBVTT/.test(s)) return "vtt";
  return "srt";
}

/** Serialise cues to SRT */
function toSrt(cues) {
  return cues
    .map((c, i) => `${i + 1}\n${formatSrtTime(c.start)} --> ${formatSrtTime(c.end)}\n${c.text}`)
    .join("\n\n") + "\n";
}

/** Serialise cues to WebVTT */
function toVtt(cues) {
  const body = cues
    .map((c) => `${formatVttTime(c.start)} --> ${formatVttTime(c.end)}\n${c.text}`)
    .join("\n\n");
  return `WEBVTT\n\n${body}\n`;
}

// ---- cue timing operations (the "editor to fix timings" core) ----

/** Shift every cue by delta seconds (start and end). */
function shiftCues(cues, delta) {
  return cues.map((c) => ({ start: c.start + delta, end: c.end + delta, text: c.text }));
}

/** Set all cue times so cue i runs [i * dur, (i+1) * dur). */
function uniformCues(cues, dur) {
  const d = Math.max(0.5, Number(dur) || 0);
  return cues.map((c, i) => ({ start: i * d, end: (i + 1) * d, text: c.text }));
}

/** Split one cue into n equal parts at time t (text divided by words). */
function splitCue(cue, t) {
  const words = String(cue.text).split(/\s+/).filter(Boolean);
  const n = words.length >= 2 ? 2 : 2;
  const half = Math.ceil(words.length / n);
  const first = words.slice(0, half).join(" ");
  const second = words.slice(half).join(" ");
  const parts = [first, second].filter(Boolean);
  const span = (cue.end - cue.start) / parts.length;
  return parts.map((text, i) => ({
    start: cue.start + i * span,
    end: cue.start + (i + 1) * span,
    text,
  }));
}

/** Merge consecutive cues whose gap is <= maxGap seconds and text joins cleanly. */
function mergeCues(cues, maxGap = 0.5) {
  if (!Array.isArray(cues) || cues.length < 2) return Array.isArray(cues) ? [...cues] : [];
  const out = [];
  for (const c of cues) {
    const prev = out[out.length - 1];
    if (prev && c.start - prev.end <= maxGap && prev.end <= c.start + 1e-9) {
      prev.end = Math.max(prev.end, c.end);
      prev.text = `${prev.text} ${c.text}`;
    } else {
      out.push({ ...c });
    }
  }
  return out;
}

/** Validate cue order/timing; returns list of human-readable problems. */
function validateCues(cues) {
  const problems = [];
  if (!Array.isArray(cues) || cues.length === 0) {
    problems.push("no cues");
    return problems;
  }
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i];
    if (!(c.end > c.start)) problems.push(`cue ${i + 1}: end must be after start`);
    if (c.start < 0) problems.push(`cue ${i + 1}: negative start`);
    if (i > 0 && c.start < cues[i - 1].end - 1e-9) problems.push(`cue ${i + 1}: overlaps cue ${i}`);
  }
  return problems;
}

module.exports = {
  parseSubtitles,
  toSrt,
  toVtt,
  detectFormat,
  shiftCues,
  uniformCues,
  splitCue,
  mergeCues,
  validateCues,
  formatSrtTime,
  formatVttTime,
};