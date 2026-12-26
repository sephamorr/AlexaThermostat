// Tests for the schedule card's pure helpers. Run with:
//   node --test tests/frontend/schedule_card.test.mjs
// No dependencies and no build step. The card is a browser script, so the few
// browser globals it touches when it loads are stubbed before importing it.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const defined = new Map();
globalThis.HTMLElement = class {};
globalThis.customElements = {
  get: (name) => defined.get(name),
  define: (name, element) => defined.set(name, element),
};
globalThis.window = globalThis;

// Imported from a data: URL so Node reads it as a module whatever its version and
// whatever package.json says (the file is a plain .js served to the browser).
const source = readFileSync(
  new URL(
    "../../custom_components/alexa_thermostat/frontend/alexa-thermostat-schedule-card.js",
    import.meta.url,
  ),
  "utf8",
);
const card = await import(`data:text/javascript,${encodeURIComponent(source)}`);
const { conflictingDays, normalize, serviceDays, sortDay, validate } = card;

const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];

const period = (time, low = 68, high = 78, extra = {}) => ({
  time,
  low,
  high,
  activity: null,
  fan_mode: null,
  ...extra,
});

function week(entries = {}) {
  return Object.fromEntries(DAYS.map((day) => [day, entries[day] ?? []]));
}

test("loading the script registers the card once", () => {
  assert.ok(defined.has("alexa-thermostat-schedule-card"));
  assert.deepEqual(
    window.customCards.map((item) => item.type),
    ["alexa-thermostat-schedule-card"],
  );
});

test("normalize fills every day, trims times, nulls missing fields and sorts", () => {
  const days = normalize({
    monday: [
      { time: "22:00:00", low: 62, high: 80, activity: "sleep" },
      { time: "06:30:00", low: 68, high: 78, activity: "home", fan_mode: "auto" },
    ],
  });
  assert.deepEqual(Object.keys(days), DAYS);
  assert.deepEqual(days.monday, [
    { time: "06:30", low: 68, high: 78, activity: "home", fan_mode: "auto" },
    { time: "22:00", low: 62, high: 80, activity: "sleep", fan_mode: null },
  ]);
  for (const day of DAYS.slice(1)) assert.deepEqual(days[day], []);
});

test("normalize treats a missing or malformed attribute as an empty week", () => {
  assert.deepEqual(normalize(undefined), week());
  assert.deepEqual(normalize({ monday: "not a list" }), week());
});

test("sortDay orders by start time without changing its input", () => {
  const entries = [period("12:00"), period("07:00"), period("23:30")];
  assert.deepEqual(
    sortDay(entries).map((entry) => entry.time),
    ["07:00", "12:00", "23:30"],
  );
  assert.equal(entries[0].time, "12:00");
});

test("validate accepts a valid week", () => {
  const days = week({
    monday: [period("07:00"), period("22:00", 62, 80)],
    sunday: [period("08:00", 70, 70)],
  });
  assert.equal(validate(days), null);
});

test("validate limits the periods per day", () => {
  const days = week({
    tuesday: Array.from({ length: 8 }, (_, hour) => period(`0${hour}:00`)),
  });
  assert.equal(validate(days), "Tuesday: at most 7 periods.");
});

test("validate needs a time on every period", () => {
  assert.equal(validate(week({ monday: [period("")] })), "Monday: every period needs a time.");
  assert.equal(validate(week({ monday: [period("7:00")] })), "Monday: every period needs a time.");
});

test("validate rejects two periods at the same time", () => {
  const days = week({ friday: [period("07:00"), period("07:00", 60, 80)] });
  assert.equal(validate(days), "Friday: two periods start at 07:00.");
});

test("validate needs both temperatures", () => {
  for (const [low, high] of [
    [NaN, 78],
    [68, NaN],
    [undefined, 78],
    [68, null],
  ]) {
    const days = week({ wednesday: [{ ...period("07:00"), low, high }] });
    assert.equal(validate(days), "Wednesday: every period needs both temperatures.");
  }
});

test("validate rejects heat above cool", () => {
  const days = week({ saturday: [period("09:15", 80, 70)] });
  assert.equal(validate(days), "Saturday: heat is above cool at 09:15.");
});

test("serviceDays without an original sends every day, sorted, without null fields", () => {
  const days = week({
    monday: [
      period("22:00", 62, 80, { activity: "sleep" }),
      period("07:00", 68, 78, { activity: "home", fan_mode: "circulate" }),
    ],
  });
  const sent = serviceDays(days);
  assert.deepEqual(Object.keys(sent), DAYS);
  assert.deepEqual(sent.monday, [
    { time: "07:00", low: 68, high: 78, activity: "home", fan_mode: "circulate" },
    { time: "22:00", low: 62, high: 80, activity: "sleep" },
  ]);
  assert.deepEqual(sent.tuesday, []);
});

test("serviceDays sends only the days that differ from the original", () => {
  const original = normalize({
    monday: [{ time: "07:00", low: 68, high: 78, activity: "home" }],
    tuesday: [{ time: "07:00", low: 68, high: 78, activity: "home" }],
  });
  const edited = structuredClone(original);
  edited.monday[0].low = 70;

  // Tuesday was read before it changed elsewhere; leaving it out keeps that change.
  assert.deepEqual(serviceDays(edited, original), {
    monday: [{ time: "07:00", low: 70, high: 78, activity: "home" }],
  });
});

test("serviceDays sends a day that was emptied", () => {
  const original = normalize({ sunday: [{ time: "08:00", low: 68, high: 78 }] });
  const edited = structuredClone(original);
  edited.sunday = [];
  assert.deepEqual(serviceDays(edited, original), { sunday: [] });
});

test("serviceDays ignores reordering and edits that were undone", () => {
  const original = normalize({
    monday: [
      { time: "07:00", low: 68, high: 78 },
      { time: "22:00", low: 62, high: 80 },
    ],
  });
  const edited = structuredClone(original);
  edited.monday.reverse();
  edited.monday[0].low = 61;
  edited.monday[0].low = 62;
  assert.deepEqual(serviceDays(edited, original), {});
});

test("conflictingDays lists only edited days that changed elsewhere", () => {
  const original = normalize({
    monday: [{ time: "07:00", low: 68, high: 78 }],
    tuesday: [{ time: "07:00", low: 68, high: 78 }],
  });
  const fresh = normalize({
    monday: [{ time: "07:00", low: 66, high: 78 }], // changed in the Alexa app
    tuesday: [{ time: "07:00", low: 66, high: 78 }], // changed too, but not being saved
  });
  const days = { monday: [], wednesday: [] };
  assert.deepEqual(conflictingDays(original, fresh, days), ["monday"]);
  assert.deepEqual(conflictingDays(original, original, days), []);
});

test("conflictingDays ignores the order of a day's periods", () => {
  const original = normalize({
    friday: [
      { time: "07:00", low: 68, high: 78 },
      { time: "22:00", low: 62, high: 80 },
    ],
  });
  const fresh = structuredClone(original);
  fresh.friday.reverse();
  assert.deepEqual(conflictingDays(original, fresh, { friday: [] }), []);
});

// The save flow, on a card object without a DOM: rendering is stubbed out.
const CLIMATE = "climate.living_room_thermostat";

function savingCard(attributeDays, freshDays) {
  const Card = defined.get("alexa-thermostat-schedule-card");
  const element = Object.create(Card.prototype);
  const calls = [];
  element._config = { entity: "switch.living_room_thermostat_schedule", climate_entity: CLIMATE };
  element._original = normalize(attributeDays);
  element._days = structuredClone(element._original);
  element._dirty = true;
  element._saving = false;
  element._error = null;
  element._updateActions = () => {};
  element._render = () => {};
  element._hass = {
    states: { [element._config.entity]: { state: "on", attributes: { days: freshDays } } },
    callService: async (domain, service, data, target, notify, returnResponse) => {
      calls.push({ domain, service, data, target, returnResponse });
      if (service === "get_schedule") {
        return { response: { [CLIMATE]: { temperature_unit: "°F", days: freshDays } } };
      }
      return {};
    },
  };
  return { element, calls };
}

const READ = { monday: [{ time: "07:00", low: 68, high: 78, activity: "home" }] };

test("save reads the schedule again, then writes only the edited days", async () => {
  const fresh = { ...READ, tuesday: [{ time: "08:00", low: 66, high: 78 }] };
  const { element, calls } = savingCard(READ, fresh);
  element._days.monday[0].low = 70;

  await element._save();

  assert.deepEqual(
    calls.map((call) => call.service),
    ["get_schedule", "set_schedule"],
  );
  assert.equal(calls[0].returnResponse, true);
  assert.deepEqual(calls[0].target, { entity_id: CLIMATE });
  // Tuesday changed elsewhere, but it is not sent, so that change is kept.
  assert.deepEqual(calls[1].data, {
    days: { monday: [{ time: "07:00", low: 70, high: 78, activity: "home" }] },
  });
  assert.equal(element._dirty, false);
  assert.equal(element._error, null);
});

test("save stops when an edited day changed elsewhere, keeping the edits", async () => {
  const fresh = { monday: [{ time: "07:00", low: 64, high: 78, activity: "home" }] };
  const { element, calls } = savingCard(READ, fresh);
  element._days.monday[0].low = 70;

  await element._save();

  assert.deepEqual(
    calls.map((call) => call.service),
    ["get_schedule"],
  );
  assert.match(element._error, /^Not saved: Monday changed elsewhere/);
  assert.equal(element._dirty, true);
  assert.equal(element._saving, false);
  assert.equal(element._days.monday[0].low, 70);
});

test("save reports a failed read and writes nothing", async () => {
  const { element, calls } = savingCard(READ, READ);
  element._days.monday[0].low = 70;
  element._hass.callService = async (domain, service) => {
    calls.push({ service });
    throw new Error("Alexa answered HTTP 500");
  };

  await element._save();

  assert.deepEqual(
    calls.map((call) => call.service),
    ["get_schedule"],
  );
  assert.equal(element._error, "Not saved: Alexa answered HTTP 500");
  assert.equal(element._dirty, true);
});
