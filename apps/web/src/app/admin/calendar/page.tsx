"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { BETA_TIMEZONE } from "@/lib/beta/config";

type AppointmentRow = {
  id: string;
  project_id: string;
  restaurant_name: string | null;
  scheduled_at: string;
  status: string;
  previewUrl: string;
  project: { status: string; setup_unlocked: boolean } | null;
};

function monthKey(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export default function AdminCalendarPage() {
  const [month, setMonth] = useState(monthKey(new Date()));
  const [rows, setRows] = useState<AppointmentRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetch(`/api/admin/appointments?month=${month}`)
      .then((r) => r.json())
      .then((data) => {
        if (!active) return;
        setRows(data.appointments || []);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [month]);

  const grouped = useMemo(() => {
    const map = new Map<string, AppointmentRow[]>();
    for (const row of rows) {
      const day = new Intl.DateTimeFormat("en-CA", {
        timeZone: BETA_TIMEZONE,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date(row.scheduled_at));
      if (!map.has(day)) map.set(day, []);
      map.get(day)!.push(row);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [rows]);

  const shiftMonth = (delta: number) => {
    const [y, m] = month.split("-").map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    setMonth(monthKey(d));
  };

  return (
    <main className="mx-auto min-h-screen max-w-4xl px-6 py-10">
      <Link href="/admin" className="text-sm text-muted hover:text-accent">
        ← Admin
      </Link>
      <div className="mt-4 flex items-center justify-between gap-4">
        <h1 className="font-[family-name:var(--font-display)] text-4xl">
          Calendar
        </h1>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => shiftMonth(-1)}
            className="rounded-full border border-line px-3 py-1 text-sm"
          >
            ←
          </button>
          <span className="px-2 py-1 text-sm">{month}</span>
          <button
            type="button"
            onClick={() => shiftMonth(1)}
            className="rounded-full border border-line px-3 py-1 text-sm"
          >
            →
          </button>
        </div>
      </div>

      {loading ? (
        <p className="mt-8 text-sm text-muted">Loading…</p>
      ) : grouped.length === 0 ? (
        <p className="mt-8 text-sm text-muted">No appointments this month.</p>
      ) : (
        <ul className="mt-8 space-y-6">
          {grouped.map(([day, items]) => (
            <li key={day}>
              <p className="font-medium">
                {new Intl.DateTimeFormat("en-US", {
                  timeZone: BETA_TIMEZONE,
                  weekday: "long",
                  month: "long",
                  day: "numeric",
                }).format(new Date(`${day}T12:00:00`))}
              </p>
              <ul className="mt-2 space-y-2">
                {items.map((appt) => (
                  <li
                    key={appt.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-panel/60 px-4 py-3"
                  >
                    <div>
                      <p className="text-sm font-medium">
                        {new Intl.DateTimeFormat("en-US", {
                          timeZone: BETA_TIMEZONE,
                          hour: "numeric",
                          minute: "2-digit",
                          hour12: true,
                        }).format(new Date(appt.scheduled_at))}
                        {" — "}
                        {appt.restaurant_name || "Restaurant"}
                      </p>
                      <p className="text-xs text-muted">
                        {appt.project?.status || "—"} · Setup{" "}
                        {appt.project?.setup_unlocked ? "unlocked" : "locked"}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <a
                        href={appt.previewUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-full border border-line px-3 py-1 text-xs hover:border-accent"
                      >
                        Preview
                      </a>
                      <Link
                        href={`/admin/projects/${appt.project_id}`}
                        className="rounded-full border border-line px-3 py-1 text-xs hover:border-accent"
                      >
                        Project
                      </Link>
                    </div>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
