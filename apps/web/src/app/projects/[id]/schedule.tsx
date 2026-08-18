"use client";

import { useEffect, useState } from "react";

type SlotDay = {
  date: string;
  label: string;
  slots: { at: string; label: string }[];
};

export default function ScheduleAppointment({
  projectId,
  onBooked,
}: {
  projectId: string;
  onBooked: (scheduledAt?: string) => void;
}) {
  const [days, setDays] = useState<SlotDay[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch(`/api/projects/${projectId}/appointments/slots`);
        const data = await res.json();
        if (!active) return;
        if (!res.ok) throw new Error(data.error || "Could not load times");
        setDays(data.days || []);
      } catch (e) {
        if (active) {
          setError(e instanceof Error ? e.message : "Could not load times");
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [projectId]);

  const book = async () => {
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/appointments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scheduledAt: selected }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not book appointment");
      onBooked(data.scheduledAt || selected);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not book appointment");
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return <p className="text-sm text-muted">Loading available times…</p>;
  }

  if (!days.length) {
    return (
      <p className="text-sm text-muted">
        No appointment slots are available right now. Check back tomorrow or
        contact Tablr.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">
        Choose a day in the next three days and a time after 1:00 PM. Your
        request goes straight to the Tablr team.
      </p>
      {days.map((day) => (
        <div key={day.date} className="rounded-xl border border-line p-4">
          <p className="font-medium">{day.label}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {day.slots.map((slot) => (
              <button
                key={slot.at}
                type="button"
                onClick={() => setSelected(slot.at)}
                className={`rounded-full border px-4 py-2 text-sm ${
                  selected === slot.at
                    ? "border-accent bg-accent/20 text-accent"
                    : "border-line hover:border-accent"
                }`}
              >
                {slot.label}
              </button>
            ))}
          </div>
        </div>
      ))}
      {error ? <p className="text-sm text-red-300">{error}</p> : null}
      <button
        type="button"
        onClick={book}
        disabled={!selected || busy}
        className="inline-flex rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-[#1a1208] disabled:opacity-60"
      >
        {busy ? "Sending…" : "Send meeting request"}
      </button>
    </div>
  );
}
