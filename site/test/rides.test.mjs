import { test } from "node:test";
import assert from "node:assert/strict";
import { parseIcs, pickRides } from "../rides.mjs";

const ics = [
  "BEGIN:VCALENDAR",
  "BEGIN:VEVENT",
  "SUMMARY:CyBlime Sunday loops",
  "DTSTART:20270103T130000Z",
  "LOCATION:Grand Army Plaza\\, Brooklyn",
  "URL:https://www.strava.com/clubs/762372/group_events/111",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "SUMMARY:Other club ride",
  "DTSTART:20270102T130000Z",
  "URL:https://www.strava.com/clubs/999/group_events/222",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "SUMMARY:CyBlime Wednesday",
  "  night ride",
  "DTSTART;TZID=America/New_York:20270106T183000",
  "DESCRIPTION:Club: CyBlime Cycling Club\\nhttps://www.strava.com/clubs/762372/group_events/333",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "SUMMARY:CyBlime old ride",
  "DTSTART:20261201T130000Z",
  "URL:https://www.strava.com/clubs/762372/group_events/444",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "SUMMARY:CyBlime bad link",
  "DTSTART:20270110T130000Z",
  "URL:javascript:alert(1)",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

test("keeps only our club's upcoming rides, in order, in New York time", () => {
  const rides = pickRides(parseIcs(ics), Date.UTC(2026, 11, 27));
  assert.deepEqual(rides.map((r) => r.title), ["CyBlime Sunday loops", "CyBlime Wednesday night ride", "CyBlime bad link"]);
  assert.equal(rides[0].rideAt, "2027-01-03T08:00");
  assert.equal(rides[0].rideWhere, "Grand Army Plaza, Brooklyn");
  assert.equal(rides[0].link, "https://www.strava.com/clubs/762372/group_events/111");
  assert.equal(rides[1].rideAt, "2027-01-06T18:30");
  assert.equal(rides[1].link, "https://www.strava.com/clubs/762372/group_events/333");
  assert.equal(rides[2].link, null);
});

test("survives junk", () => {
  assert.deepEqual(pickRides(parseIcs("not a calendar")), []);
  assert.deepEqual(pickRides(parseIcs("BEGIN:VEVENT\nSUMMARY:x\nDTSTART:bad\nEND:VEVENT")), []);
});
