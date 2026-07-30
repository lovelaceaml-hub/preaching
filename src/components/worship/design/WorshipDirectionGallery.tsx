import {
  ArrowRight,
  CalendarRange,
  Columns3,
  ListChecks,
  ShieldCheck,
  UsersRound,
} from "lucide-react";
import Link from "next/link";
import styles from "./worship-directions.module.css";

const directions = [
  {
    id: "command-board",
    number: "01",
    title: "Command Board",
    adjectives: "Decisive · panoramic · exact",
    concept:
      "The schedule behaves like a dispatch board: unfinished work interrupts the grid, and every published cell has an owner.",
    signature: "A live exception band sits directly above the service matrix.",
    icon: Columns3,
    palette: ["#17212b", "#f6b94a", "#f7f3ea"],
    className: styles.commandCard,
    axes: "Dense grid · compact type · dark ink · direct state changes",
  },
  {
    id: "service-timeline",
    number: "02",
    title: "Service Timeline",
    adjectives: "Ceremonial · paced · reassuring",
    concept:
      "Each service is a composed sequence in time, so coordinators plan one gathering at a time and members see where their duty belongs.",
    signature: "A continuous time spine joins service, duties, review, and publication.",
    icon: CalendarRange,
    palette: ["#672d32", "#d7aa66", "#fbf5e9"],
    className: styles.timelineCard,
    axes: "Editorial timeline · large type · warm paper · guided reveals",
  },
  {
    id: "department-desk",
    number: "03",
    title: "Department Desk",
    adjectives: "Tactile · collegial · adaptable",
    concept:
      "Scheduling begins with a trusted roster: people and accommodations stay visible while duties are placed into a shared service tray.",
    signature: "A roster rail and assignment tray remain paired as one working surface.",
    icon: UsersRound,
    palette: ["#21483e", "#e4a84b", "#e8f1eb"],
    className: styles.deskCard,
    axes: "Split workspace · medium type · cool textile · sliding inspector",
  },
] as const;

export function WorshipDirectionGallery() {
  return (
    <div className={styles.fixedCanvas}>
      <div className={styles.gallery}>
        <a className={styles.skipLink} href="#direction-list">
          Skip to directions
        </a>
        <header className={styles.galleryHeader}>
          <div>
            <p className={styles.kicker}>LV Zion · fictional design review</p>
            <h1>Three ways to make every duty clear.</h1>
          </div>
          <div className={styles.galleryIntro}>
            <p>
              Each direction includes a coordinator journey, a member journey,
              and empty, loading, error, and success states.
            </p>
            <span>
              <ShieldCheck aria-hidden="true" />
              No production or personal data
            </span>
          </div>
        </header>

        <main id="direction-list" className={styles.directionGrid}>
          {directions.map((direction) => {
            const Icon = direction.icon;
            return (
              <article
                key={direction.id}
                className={`${styles.directionCard} ${direction.className}`}
              >
                <div className={styles.directionNumber}>{direction.number}</div>
                <div className={styles.miniature} aria-hidden="true">
                  <Icon />
                  <div>
                    <span />
                    <span />
                    <span />
                  </div>
                </div>
                <p className={styles.cardKicker}>{direction.adjectives}</p>
                <h2>{direction.title}</h2>
                <p className={styles.concept}>{direction.concept}</p>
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
                <Link href={`/worship-directions/${direction.id}`}>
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
            Try each direction at phone and desktop width. Selection comes after
            the journeys—not from a color preference.
          </p>
        </footer>
      </div>
    </div>
  );
}
