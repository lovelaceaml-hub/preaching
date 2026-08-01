import type { PublicRoomBooking, PublicWorshipService } from "@/lib/firebase-public-schedules";

function displayDate(date: string): string {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "America/Los_Angeles",
  }).format(new Date(`${date}T12:00:00`));
}

function displayTime(time: string): string {
  const [hour, minute] = time.split(":").map(Number);
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour >= 12 ? "PM" : "AM"}`;
}

function roomsByDate(bookings: PublicRoomBooking[]): [string, PublicRoomBooking[]][] {
  const grouped: Record<string, PublicRoomBooking[]> = {};
  for (const booking of bookings) (grouped[booking.date] ??= []).push(booking);
  return Object.entries(grouped);
}

function UnavailableSchedule({ title }: { title: string }) {
  return (
    <section className="rounded-3xl border border-[#d7d0c5] bg-[#fffdf9] p-7 shadow-[0_12px_35px_rgba(71,61,48,0.06)] sm:p-9">
      <h2 className="text-xl font-semibold tracking-[-0.02em]">{title} is temporarily unavailable.</h2>
      <p className="mt-3 max-w-xl leading-7 text-[#606861]">Refresh to try the live schedule again. Sign-in and editing remain unavailable in this public view.</p>
    </section>
  );
}

function ScheduleIntro({ children }: { children: React.ReactNode }) {
  return (
    <main id="main-content" className="min-h-screen bg-[#f4f1eb] px-5 py-8 text-[#27343d] sm:px-8 sm:py-12">
      <div className="mx-auto max-w-5xl">
        <p className="text-sm font-semibold uppercase tracking-[0.16em] text-[#8c4a37]">Live Firebase schedule</p>
        {children}
      </div>
    </main>
  );
}

export function PublicWorshipSchedule({ services }: { services: PublicWorshipService[] | null }) {
  return (
    <ScheduleIntro>
      <h1 className="mt-4 text-4xl font-semibold tracking-[-0.045em] sm:text-5xl">Live Worship Duty schedule</h1>
      <p className="mt-4 max-w-2xl leading-7 text-[#606861]">The current published Worship Duty schedule. This public view is read-only.</p>
      <div className="mt-8">
        {services === null ? <UnavailableSchedule title="The Worship Duty schedule" /> : services.length === 0 ? (
          <UnavailableSchedule title="No upcoming Worship Duty services" />
        ) : (
          <div className="grid gap-5">
            {services.map((service) => {
              const name = [service.worship, service.service].filter(Boolean).join(" · ") || "Worship service";
              const assignments = Object.entries(service.assignments);
              return (
                <section key={`${service.date}-${service.time}-${name}`} className="rounded-3xl border border-[#d7d0c5] bg-[#fffdf9] p-6 shadow-[0_12px_35px_rgba(71,61,48,0.06)] sm:p-8">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-5 gap-y-2">
                    <h2 className="text-2xl font-semibold tracking-[-0.025em]">{name}</h2>
                    <p className="font-semibold text-[#7f3929]">{displayDate(service.date)} · {displayTime(service.time)}</p>
                  </div>
                  {assignments.length ? (
                    <dl className="mt-6 grid gap-x-8 gap-y-3 border-t border-[#e6dfd4] pt-5 sm:grid-cols-2">
                      {assignments.map(([duty, member]) => (
                        <div key={duty} className="flex items-baseline justify-between gap-4">
                          <dt className="text-sm text-[#69716b]">{duty}</dt>
                          <dd className="text-right text-sm font-semibold">{member}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : <p className="mt-5 border-t border-[#e6dfd4] pt-5 text-sm text-[#69716b]">Assignments will appear when published.</p>}
                </section>
              );
            })}
          </div>
        )}
      </div>
    </ScheduleIntro>
  );
}

export function PublicRoomsSchedule({ bookings }: { bookings: PublicRoomBooking[] | null }) {
  return (
    <ScheduleIntro>
      <h1 className="mt-4 text-4xl font-semibold tracking-[-0.045em] sm:text-5xl">Live Study Rooms schedule</h1>
      <p className="mt-4 max-w-2xl leading-7 text-[#606861]">The current Firebase lobby timetable for Rooms 1–4. This public view is read-only.</p>
      <div className="mt-8">
        {bookings === null ? <UnavailableSchedule title="The Study Rooms schedule" /> : bookings.length === 0 ? (
          <UnavailableSchedule title="No upcoming Study Rooms bookings" />
        ) : (
          <div className="grid gap-5">
            {roomsByDate(bookings).map(([date, dailyBookings]) => (
              <section key={date} className="rounded-3xl border border-[#d7d0c5] bg-[#fffdf9] p-6 shadow-[0_12px_35px_rgba(71,61,48,0.06)] sm:p-8">
                <h2 className="text-2xl font-semibold tracking-[-0.025em]">{displayDate(date)}</h2>
                <ul className="mt-5 divide-y divide-[#e6dfd4] border-y border-[#e6dfd4]">
                  {dailyBookings.map((booking) => (
                    <li key={`${booking.room}-${booking.start}-${booking.end}-${booking.name}`} className="grid gap-1 py-4 sm:grid-cols-[8rem_1fr_auto] sm:items-baseline sm:gap-5">
                      <p className="font-semibold text-[#7f3929]">{displayTime(booking.start)}–{displayTime(booking.end)}</p>
                      <p className="font-semibold">{booking.room.replace("room-", "Room ")}</p>
                      <p className="text-sm text-[#69716b]">{booking.name}</p>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>
    </ScheduleIntro>
  );
}
