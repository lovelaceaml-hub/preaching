"use client";

import { ArrowRight, Clock3, Music3 } from "lucide-react";
import { useMemo, useState } from "react";
import { MemberDutyActions } from "@/components/worship/MemberDutyActions";
import { WorshipNotificationControl } from "@/components/worship/WorshipNotificationControl";
import { groupServicesByMonth, initialScheduleMonthKey, scheduleMonthKey } from "@/lib/worship/schedule-months";
import type { WorshipAppSnapshot } from "@/lib/worship/types";
import styles from "@/components/worship/design/worship-directions.module.css";
import {
  type WorshipTimelineScreen,
  displayTime,
  serviceMonth,
  serviceDateParts,
  initials,
} from "@/components/worship/worship-timeline-shared";
import { TimelineMonthNavigation, TimelineState } from "@/components/worship/WorshipTimelineChrome";

/** The full weekday. `serviceDateParts().day` is the abbreviation, which reads
 *  as "Sat is published." in a headline — fine in a date column, wrong in prose. */
function weekdayName(value: string): string {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    timeZone: "America/Los_Angeles",
  }).format(new Date(`${value}T12:00:00-07:00`));
}

export function MemberTimeline({
  snapshot,
  screen,
  preview,
  publicDemo,
  displayName,
  onSelectScreen,
  onPlanSongs,
}: {
  snapshot: WorshipAppSnapshot;
  screen: WorshipTimelineScreen;
  preview: boolean;
  publicDemo: boolean;
  displayName: string;
  onSelectScreen: (screen: WorshipTimelineScreen) => void;
  onPlanSongs?: (serviceId: string) => void;
}) {
  const ownDutyServices = snapshot.services.filter((service) =>
    service.assignments.some((assignment) => assignment.isOwnDuty),
  );
  const months = useMemo(
    () => groupServicesByMonth(snapshot.services),
    [snapshot.services],
  );
  const defaultMonthKey = initialScheduleMonthKey(
    months.map((month) => month.key),
  );
  const [selectedMonthKey, setSelectedMonthKey] = useState(defaultMonthKey);
  const selectedMonth =
    months.find((month) => month.key === selectedMonthKey) ?? months[0];
  const monthServices = selectedMonth?.services ?? [];
  const firstDutyInSelectedMonth = ownDutyServices.find(
    (service) => scheduleMonthKey(service.serviceDate) === selectedMonth?.key,
  );
  const [selectedServiceId, setSelectedServiceId] = useState(
    firstDutyInSelectedMonth?.id ?? monthServices[0]?.id ?? snapshot.services[0]?.id ?? "",
  );
  const selectedService =
    snapshot.services.find((service) => service.id === selectedServiceId) ??
    firstDutyInSelectedMonth ??
    monthServices[0] ??
    snapshot.services[0];
  const selectedOwnAssignments =
    selectedService?.assignments.filter((assignment) => assignment.isOwnDuty) ??
    [];
  const selectedOwnAssignment = selectedOwnAssignments[0];

  if (!selectedService) {
    return (
      <TimelineState
        screen="empty"
        role="member"
        preview={preview}
        onContinue={() => window.location.reload()}
      />
    );
  }
  const parts = serviceDateParts(selectedService.serviceDate);
  const step =
    screen === "assign"
      ? "duty"
      : screen === "review"
        ? "acknowledge"
        : screen === "published"
        ? "request"
        : "schedule";

  function selectMonth(monthKey: string) {
    const month = months.find((candidate) => candidate.key === monthKey);
    if (!month?.services[0]) return;
    const ownDuty = ownDutyServices.find(
      (service) => scheduleMonthKey(service.serviceDate) === monthKey,
    );
    setSelectedMonthKey(monthKey);
    setSelectedServiceId(ownDuty?.id ?? month.services[0].id);
    onSelectScreen("schedule");
  }

  return (
    <div className={`${styles.memberView} ${styles.member_timeline}`}>
      <header className={styles.memberHero}>
        <div>
          {/*
            Nobody is signed in on the public page, so "My schedule" is a claim
            about a person who is not there, and "Sat is published." is an
            abbreviation reporting on a workflow the reader has no part in. The
            public reading says what the page is: the schedule the church
            published, and who is on it.
          */}
          <p>
            {publicDemo ? "Published schedule" : "My schedule"} ·{" "}
            {serviceMonth(selectedService.serviceDate)}
          </p>
          <h2>
            {step === "schedule"
              ? publicDemo
                ? `Who is serving on ${weekdayName(selectedService.serviceDate)}.`
                : selectedOwnAssignment
                ? preview
                  ? "Your next duty is Saturday."
                  : `Your next duty is ${parts.day}.`
                : `${parts.day} is published.`
              : step === "duty"
                ? `${selectedOwnAssignment?.roleName ?? selectedService.name} · ${displayTime(selectedService.localStartTime)}`
                : step === "acknowledge"
                  ? "Let your coordinator know."
                  : "Request a change"}
          </h2>
        </div>
        {/* An avatar with no account behind it is two initials of nobody. */}
        {publicDemo ? null : <span>{initials(displayName)}</span>}
      </header>

      <section className={styles.memberPrimary}>
        <div className={styles.memberDate}>
          <span>{parts.month.toUpperCase()}</span>
          <strong>{parts.date}</strong>
          <small>{parts.day.toUpperCase()}</small>
        </div>
        <div className={styles.memberDuty}>
          <p>
            {publicDemo
              ? "This service"
              : step === "request"
                ? "Current assignment"
                : selectedService.name}
          </p>
          <h3>
            {/*
              "No duty assigned" is the largest text on the public page today,
              and it is answering a question nobody asked: a visitor who is not
              signed in has no duty by definition. The public reading names the
              service instead, which is what the list underneath belongs to.
            */}
            {publicDemo
              ? selectedService.name
              : selectedOwnAssignments.length
                ? selectedOwnAssignments
                    .map((assignment) => assignment.roleName)
                    .join(" · ")
                : "No duty assigned"}
          </h3>
          <span>
            <Clock3 aria-hidden="true" />
            {displayTime(selectedService.localStartTime)}
          </span>
          {/*
            The deep link Section 8 asks for. It only appears on a duty that is
            actually a Presider duty — the planner is where that person decides
            what the congregation sings, and making them find it under a menu
            after reading "you are presiding" is the kind of gap that ends with
            the songs being chosen in the car park.
          */}
          {!publicDemo &&
          onPlanSongs &&
          selectedOwnAssignments.some((assignment) => assignment.isPresider) ? (
            <button
              type="button"
              className={styles.textButton}
              onClick={() => onPlanSongs(selectedService.id)}
            >
              <Music3 aria-hidden="true" />
              Plan the songs for this service
            </button>
          ) : null}
          {step === "duty" ? (
            <div className={styles.dutyDetails}>
              <span>{selectedOwnAssignment?.departmentName ?? "Published schedule"}</span>
              <span>Open the app for current instructions</span>
              <span>Lock-screen alerts never include duty details</span>
            </div>
          ) : null}
          {step === "acknowledge"
            ? selectedOwnAssignments.map((assignment) => (
                <MemberDutyActions
                  key={assignment.id}
                  assignmentId={assignment.id}
                  acknowledgedAt={assignment.acknowledgedAt}
                  state={assignment.state}
                  changeRequestedByMember={
                    assignment.changeRequestedByMember
                  }
                  localOnly={preview}
                  actorId={snapshot.capabilities.userId}
                />
              ))
            : null}
          {step === "request"
            ? selectedOwnAssignments.map((assignment) => (
                <MemberDutyActions
                  key={assignment.id}
                  assignmentId={assignment.id}
                  acknowledgedAt={assignment.acknowledgedAt}
                  state={assignment.state}
                  changeRequestedByMember={
                    assignment.changeRequestedByMember
                  }
                  startWithRequest
                  localOnly={preview}
                  actorId={snapshot.capabilities.userId}
                />
              ))
            : null}
        </div>
      </section>

      <section
        className={styles.publishedAssignmentList}
        aria-label={`Published assignments for ${parts.long}`}
      >
        <p>Everyone serving in this service</p>
        {selectedService.assignments.length ? (
          selectedService.assignments.map((assignment) => (
            <article
              key={assignment.id}
              className={assignment.isOwnDuty ? styles.ownPublishedDuty : undefined}
            >
              <span>
                <strong>{assignment.roleName}</strong>
                <small>{assignment.departmentName}</small>
              </span>
              <span>
                {assignment.memberDisplayName}
                {assignment.isOwnDuty ? <small>Your duty</small> : null}
              </span>
            </article>
          ))
        ) : (
          <span>No assignments are published for this service.</span>
        )}
      </section>

      {step === "schedule" && selectedOwnAssignment ? (
        <button
          type="button"
          className={styles.memberAction}
          onClick={() => onSelectScreen("assign")}
        >
          View duty details
          <ArrowRight aria-hidden="true" />
        </button>
      ) : null}
      {step === "duty" && selectedOwnAssignment ? (
        <button
          type="button"
          className={styles.memberAction}
          onClick={() => onSelectScreen("review")}
        >
          Continue to acknowledge
          <ArrowRight aria-hidden="true" />
        </button>
      ) : null}
      {step === "acknowledge" && selectedOwnAssignment ? (
        <button
          type="button"
          className={styles.textButton}
          onClick={() => onSelectScreen("published")}
        >
          I need to request a change
        </button>
      ) : null}

      <TimelineMonthNavigation
        months={months}
        selectedMonthKey={selectedMonth?.key ?? ""}
        onSelectMonth={selectMonth}
      />

      <section className={styles.otherServices}>
        <p>Published schedule · {selectedMonth?.label}</p>
        {monthServices.map((service) => {
          const ownDuties = service.assignments.filter(
            (assignment) => assignment.isOwnDuty,
          );
          const serviceParts = serviceDateParts(service.serviceDate);
          return (
            <button
              type="button"
              className={styles.memberServiceRow}
              key={service.id}
              aria-current={service.id === selectedService.id ? "date" : undefined}
              onClick={() => {
                setSelectedMonthKey(scheduleMonthKey(service.serviceDate));
                setSelectedServiceId(service.id);
                onSelectScreen("schedule");
              }}
            >
              <span>
                {serviceParts.day} {serviceParts.date} · {displayTime(service.localStartTime)}
              </span>
              <strong>
                {service.assignments.length}{" "}
                {service.assignments.length === 1 ? "duty" : "duties"}
                {ownDuties.length ? ` · ${ownDuties.length} yours` : ""}
              </strong>
            </button>
          );
        })}
      </section>
      {!publicDemo ? <WorshipNotificationControl actorId={snapshot.capabilities.userId} /> : null}
    </div>
  );
}
