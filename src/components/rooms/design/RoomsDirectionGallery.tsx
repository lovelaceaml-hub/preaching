import {
  ArrowRight,
  CalendarRange,
  DoorOpen,
  ListChecks,
  Rows3,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import styles from "./rooms-directions.module.css";

const directions = [
  {
    id: "open-span",
    number: "01",
    title: "Open Span",
    adjectives: "Measured · breathable · precise",
    concept:
      "Available time reads as an uninterrupted opening in the day, not as an empty spreadsheet cell.",
    signature:
      "The chosen start and exact ending become one continuous teal span.",
    icon: Rows3,
    palette: ["#153f3a", "#67a99b", "#f2f6f1"],
    className: styles.lanesCard,
    axes: "Wide lanes · open type · cool canvas · expanding selection",
  },
  {
    id: "quiet-ledger",
    number: "02",
    title: "Quiet Ledger",
    adjectives: "Precise · compact · assured",
    concept:
      "The room schedule becomes a well-kept reservation book: exact times stay dense while the next action remains unmistakable.",
    signature:
      "A ruled reservation receipt stays beside the schedule and records each choice.",
    icon: CalendarRange,
    palette: ["#193a31", "#b68b50", "#fbf7ed"],
    className: styles.ledgerCard,
    axes: "Ruled list · compact type · warm paper · persistent receipt",
  },
  {
    id: "service-day",
    number: "03",
    title: "Service-Day Chapters",
    adjectives: "Paced · contextual · welcoming",
    concept:
      "The day unfolds around services, helping members understand when rooms close, reopen, and become useful again.",
    signature:
      "Service bands act as chapter breaks between three bookable parts of the day.",
    icon: DoorOpen,
    palette: ["#234743", "#d99b72", "#f7f1e7"],
    className: styles.serviceCard,
    axes: "Vertical chapters · expressive type · soft mineral color · guided reveal",
  },
] as const;

export function RoomsDirectionGallery() {
  return (
    <div className={styles.galleryCanvas}>
      <a className={styles.skipLink} href="#rooms-direction-list">
        Skip to directions
      </a>
      <div className={styles.galleryInner}>
        <header className={styles.galleryHeader}>
          <div>
            <p className={styles.galleryKicker}>LV Zion · fictional design review</p>
            <h1>Three calmer ways to find an open room.</h1>
          </div>
          <div className={styles.galleryIntro}>
            <p>
              Each direction is clickable on phone and desktop and includes the
              booking path, My reservations, coordinator tools, and important states.
            </p>
            <span>
              <ShieldCheck aria-hidden="true" />
              Fictional names and reservations only
            </span>
          </div>
        </header>

        <main id="rooms-direction-list" className={styles.directionGrid}>
          {directions.map((direction) => {
            const Icon = direction.icon;
            return (
              <article
                key={direction.id}
                className={`${styles.directionCard} ${direction.className}`}
              >
                <div className={styles.directionNumber}>{direction.number}</div>
                <div className={styles.directionMiniature} aria-hidden="true">
                  <Icon />
                  <div>
                    <span />
                    <span />
                    <span />
                  </div>
                </div>
                <p className={styles.cardKicker}>{direction.adjectives}</p>
                <h2>{direction.title}</h2>
                <p className={styles.cardConcept}>{direction.concept}</p>
                <dl>
                  <div>
                    <dt>Signature move</dt>
                    <dd>{direction.signature}</dd>
                  </div>
                  <div>
                    <dt>Visual axes</dt>
                    <dd>{direction.axes}</dd>
                  </div>
                </dl>
                <div className={styles.palette} aria-label={`${direction.title} palette`}>
                  {direction.palette.map((color) => (
                    <span key={color} style={{ background: color }} />
                  ))}
                </div>
                <Link href={`/rooms-directions/${direction.id}`}>
                  Open clickable direction
                  <ArrowRight aria-hidden="true" />
                </Link>
              </article>
            );
          })}
        </main>

        <footer className={styles.galleryFooter}>
          <ListChecks aria-hidden="true" />
          <p>
            Try booking a room in each direction, then check My reservations and
            Coordinator. Choose the journey that feels right, not only the palette.
          </p>
        </footer>
      </div>
    </div>
  );
}
