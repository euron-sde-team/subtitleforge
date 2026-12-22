"use strict";

const test = require("node:test");
const assert = require("node:assert");

const {
  parseSubtitles, toSrt, toVtt, detectFormat,
  shiftCues, uniformCues, splitCue, mergeCues, validateCues,
  formatSrtTime, formatVttTime,
} = require("../src/subtitles.js");

const SRT = `1
00:00:01,000 --> 00:00:04,000
Hello world, this is a test.

2
00:00:05,500 --> 00:00:08,000
Second line here.
`;

const VTT = `WEBVTT

00:00:01.000 --> 00:00:04.000
Hello world

00:00:05.500 --> 00:00:08.000
Second line
`;

test("parseSubtitles: parses SRT cues with times in seconds", () => {
  const cues = parseSubtitles(SRT);
  assert.strictEqual(cues.length, 2);
  assert.strictEqual(cues[0].start, 1);
  assert.strictEqual(cues[0].end, 4);
  assert.strictEqual(cues[0].text, "Hello world, this is a test.");
  assert.strictEqual(cues[1].start, 5.5);
  assert.strictEqual(cues[1].end, 8);
});

test("parseSubtitles: parses WebVTT (skips WEBVTT header)", () => {
  const cues = parseSubtitles(VTT);
  assert.strictEqual(cues.length, 2);
  assert.strictEqual(cues[0].start, 1);
  assert.strictEqual(cues[1].text, "Second line");
});

test("parseSubtitles: parses WebVTT cues without hours (MM:SS)", () => {
  const raw = `WEBVTT

00:01.000 --> 00:04.000 align:start
Hello there

01:02.500 --> 01:05.000
Second line
`;
  const cues = parseSubtitles(raw);
  assert.strictEqual(cues.length, 2);
  assert.strictEqual(cues[0].start, 1);
  assert.strictEqual(cues[0].end, 4);
  assert.strictEqual(cues[0].text, "Hello there");
  assert.strictEqual(cues[1].start, 62.5);
  assert.strictEqual(cues[1].end, 65);
});

test("parseSubtitles: parses SRT cues without hours (MM:SS)", () => {
  const raw = `1
00:01,000 --> 00:04,000
Hello there

2
01:02,500 --> 01:05,000
Second line
`;
  const cues = parseSubtitles(raw);
  assert.strictEqual(cues.length, 2);
  assert.strictEqual(cues[0].start, 1);
  assert.strictEqual(cues[0].end, 4);
  assert.strictEqual(cues[1].start, 62.5);
  assert.strictEqual(cues[1].end, 65);
});

test("parseSubtitles: hour-less start with hours on the end", () => {
  const raw = `WEBVTT

00:59.000 --> 01:00:04.000
Crossing into the next hour

1:02,000 --> 1:03:05,000
SRT-style, mixed widths
`;
  const cues = parseSubtitles(raw);
  assert.strictEqual(cues.length, 2);
  assert.strictEqual(cues[0].start, 59);
  assert.strictEqual(cues[0].end, 3604);
  assert.strictEqual(cues[1].start, 62);
  assert.strictEqual(cues[1].end, 3785);
});

test("parseSubtitles: keeps hour-less cues mixed with hour cues", () => {
  const raw = `WEBVTT

00:01.000 --> 00:04.000
Short timestamp

00:00:05.500 --> 00:00:08.000
Long timestamp

01:00.000 --> 01:03.000
Another short one
`;
  const cues = parseSubtitles(raw);
  assert.strictEqual(cues.length, 3);
  assert.deepStrictEqual(cues.map((c) => c.text), ["Short timestamp", "Long timestamp", "Another short one"]);
  assert.strictEqual(cues[1].start, 5.5);
  assert.strictEqual(cues[2].start, 60);
});

test("parseSubtitles: parses three-digit hours (100:00:01.000)", () => {
  const vtt = `WEBVTT

100:00:01.000 --> 100:00:04.000
Long recording
`;
  const cues = parseSubtitles(vtt);
  assert.strictEqual(cues.length, 1);
  assert.strictEqual(cues[0].start, 360001);
  assert.strictEqual(cues[0].end, 360004);

  const srt = `1
100:00:01,000 --> 100:00:04,000
Long recording
`;
  const srtCues = parseSubtitles(srt);
  assert.strictEqual(srtCues.length, 1);
  assert.strictEqual(srtCues[0].start, 360001);
  assert.strictEqual(srtCues[0].end, 360004);
});

test("parseSubtitles: empty/garbage input gives no cues", () => {
  assert.deepStrictEqual(parseSubtitles(""), []);
  assert.deepStrictEqual(parseSubtitles("   "), []);
  assert.deepStrictEqual(parseSubtitles("no timestamps at all"), []);
});

test("parseSubtitles: multi-line cue text is joined", () => {
  const raw = "1\n00:00:01,000 --> 00:00:03,000\nLine one\nLine two\n";
  const cues = parseSubtitles(raw);
  assert.strictEqual(cues.length, 1);
  assert.strictEqual(cues[0].text, "Line one\nLine two");
});

test("parseSubtitles: cues are sorted by start time", () => {
  const raw = "1\n00:00:10,000 --> 00:00:12,000\nLater\n\n2\n00:00:01,000 --> 00:00:03,000\nEarlier\n";
  const cues = parseSubtitles(raw);
  assert.strictEqual(cues[0].text, "Earlier");
  assert.strictEqual(cues[1].text, "Later");
});

test("formatSrtTime / formatVttTime: zero-padded formats", () => {
  assert.strictEqual(formatSrtTime(0), "00:00:00,000");
  assert.strictEqual(formatSrtTime(3661.5), "01:01:01,500");
  assert.strictEqual(formatVttTime(3661.5), "01:01:01.500");
});

test("toSrt: round-trips through parseSubtitles", () => {
  const cues = parseSubtitles(SRT);
  const srt = toSrt(cues);
  const again = parseSubtitles(srt);
  assert.deepStrictEqual(again, cues);
  assert.match(srt, /^1\n00:00:01,000 --> 00:00:04,000\n/);
});

test("toVtt: emits WEBVTT header and round-trips", () => {
  const cues = parseSubtitles(VTT);
  const vtt = toVtt(cues);
  assert.match(vtt, /^WEBVTT\n\n/);
  const again = parseSubtitles(vtt);
  assert.strictEqual(again.length, 2);
  assert.strictEqual(again[1].text, "Second line");
});

test("detectFormat: WEBVTT header vs SRT", () => {
  assert.strictEqual(detectFormat(VTT), "vtt");
  assert.strictEqual(detectFormat(SRT), "srt");
  assert.strictEqual(detectFormat(""), "srt");
});

test("shiftCues: shifts every cue by delta", () => {
  const cues = parseSubtitles(SRT);
  const shifted = shiftCues(cues, 2);
  assert.strictEqual(shifted[0].start, 3);
  assert.strictEqual(shifted[0].end, 6);
  assert.strictEqual(shifted[1].start, 7.5);
});

test("shiftCues: negative delta is allowed", () => {
  const cues = [{ start: 5, end: 8, text: "x" }];
  const shifted = shiftCues(cues, -1.5);
  assert.strictEqual(shifted[0].start, 3.5);
  assert.strictEqual(shifted[0].end, 6.5);
});

test("uniformCues: equal durations from zero", () => {
  const cues = [{ text: "a" }, { text: "b" }, { text: "c" }];
  const fixed = uniformCues(cues, 2);
  assert.deepStrictEqual(fixed.map((c) => [c.start, c.end]), [[0, 2], [2, 4], [4, 6]]);
});

test("uniformCues: bad duration falls back to 0.5s", () => {
  const cues = [{ text: "a" }, { text: "b" }];
  const fixed = uniformCues(cues, "not-a-number");
  assert.deepStrictEqual(fixed.map((c) => [c.start, c.end]), [[0, 0.5], [0.5, 1]]);
});

test("splitCue: halves a cue into two equal parts", () => {
  const cue = { start: 0, end: 4, text: "one two three four" };
  const parts = splitCue(cue, 2);
  assert.strictEqual(parts.length, 2);
  assert.strictEqual(parts[0].start, 0);
  assert.strictEqual(parts[1].end, 4);
  assert.strictEqual(parts[0].text + " " + parts[1].text, "one two three four");
});

test("mergeCues: joins cues separated by small gaps", () => {
  const cues = [
    { start: 0, end: 2, text: "Hello" },
    { start: 2.3, end: 4, text: "world" },
    { start: 10, end: 12, text: "far away" },
  ];
  const merged = mergeCues(cues, 0.5);
  assert.strictEqual(merged.length, 2);
  assert.strictEqual(merged[0].text, "Hello world");
  assert.strictEqual(merged[0].end, 4);
});

test("validateCues: detects overlap and bad ordering", () => {
  assert.deepStrictEqual(validateCues([]), ["no cues"]);
  const bad = [
    { start: 0, end: 5, text: "a" },
    { start: 3, end: 6, text: "b" }, // overlaps
    { start: 6, end: 4, text: "c" }, // end before start
  ];
  const problems = validateCues(bad);
  assert.ok(problems.some((p) => /overlaps/.test(p)));
  assert.ok(problems.some((p) => /end must be after start/.test(p)));
});

test("validateCues: clean cues have no problems", () => {
  assert.deepStrictEqual(validateCues(parseSubtitles(SRT)), []);
});