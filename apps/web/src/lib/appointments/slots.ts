import {
  APPOINTMENT_BOOKING_DAYS,
  APPOINTMENT_DURATION_MINUTES,
  APPOINTMENT_EARLIEST_HOUR,
  APPOINTMENT_LATEST_HOUR,
  BETA_TIMEZONE,
} from "@/lib/beta/config";

export type SlotDay = {
  date: string; // YYYY-MM-DD
  label: string;
  slots: { at: string; label: string }[];
};

function tzParts(date: Date, timeZone: string) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = fmt.formatToParts(date);
  const get = (t: string) =>
    Number(parts.find((p) => p.type === t)?.value || 0);
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
  };
}

/** Build an ISO timestamp for a local slot in the beta timezone. */
export function slotToIso(
  dateYmd: string,
  hour: number,
  minute: number,
): string {
  // Offset for America/Detroit on the given date (handles DST).
  const probe = new Date(`${dateYmd}T12:00:00`);
  const local = tzParts(probe, BETA_TIMEZONE);
  const utcMs = Date.UTC(local.year, local.month - 1, local.day, 12, 0, 0);
  const offsetMs = utcMs - probe.getTime();
  const target = new Date(
    Date.UTC(
      Number(dateYmd.slice(0, 4)),
      Number(dateYmd.slice(5, 7)) - 1,
      Number(dateYmd.slice(8, 10)),
      hour,
      minute,
      0,
    ) - offsetMs,
  );
  return target.toISOString();
}

export function formatSlotLabel(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: BETA_TIMEZONE,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(iso));
}

export function formatDayLabel(dateYmd: string): string {
  const d = new Date(`${dateYmd}T12:00:00`);
  return new Intl.DateTimeFormat("en-US", {
    timeZone: BETA_TIMEZONE,
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(d);
}

/** Generate the next N days that still have bookable afternoon slots. */
export function generateCandidateSlots(
  now = new Date(),
  durationMinutes = APPOINTMENT_DURATION_MINUTES,
): SlotDay[] {
  const days: SlotDay[] = [];
  const taken = new Set<string>();

  for (let d = 0; days.length < APPOINTMENT_BOOKING_DAYS && d < 16; d++) {
    const day = new Date(now.getTime() + d * 86400000);
    const p = tzParts(day, BETA_TIMEZONE);
    const ymd = `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
    if (days.some((existing) => existing.date === ymd)) continue;

    const slots: { at: string; label: string }[] = [];

    for (
      let mins = APPOINTMENT_EARLIEST_HOUR * 60;
      mins <= APPOINTMENT_LATEST_HOUR * 60;
      mins += durationMinutes
    ) {
      const hour = Math.floor(mins / 60);
      const minute = mins % 60;
      const iso = slotToIso(ymd, hour, minute);
      if (new Date(iso) <= now) continue;
      if (taken.has(iso)) continue;
      slots.push({ at: iso, label: formatSlotLabel(iso) });
    }

    if (slots.length) {
      days.push({ date: ymd, label: formatDayLabel(ymd), slots });
    }
  }
  return days;
}

export function filterBookedSlots(
  days: SlotDay[],
  bookedIsos: string[],
): SlotDay[] {
  const booked = new Set(bookedIsos);
  return days
    .map((day) => ({
      ...day,
      slots: day.slots.filter((s) => !booked.has(s.at)),
    }))
    .filter((day) => day.slots.length > 0);
}
