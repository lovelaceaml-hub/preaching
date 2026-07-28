import { AlertIcon, ChevronRightIcon, LayersIcon, MailIcon, ShieldIcon, UsersIcon } from "./icons";
import { ScopeCue } from "./ui";
import type { ManagementSnapshot } from "./types";

export function OverviewPanel({ snapshot, onNavigate, onSelectAgeGroup }: { snapshot: ManagementSnapshot; onNavigate: (tab: "structure" | "people" | "invitations") => void; onSelectAgeGroup: (id: string) => void }) {
  const activeAgeGroups = snapshot.ageGroups.filter((item) => !item.archived);
  const memberCount = activeAgeGroups.reduce((sum, item) => sum + item.memberCount, 0);
  const leaderOpenings = activeAgeGroups.flatMap((item) => item.groups).filter((item) => !item.archived && !item.leaderName).length;
  const pendingInvites = snapshot.invitations.filter((item) => item.status === "pending" || item.status === "setting_up").length;

  return (
    <div className="space-y-6">
      <section className="overflow-hidden rounded-[24px] border border-[#e9e3df] bg-gradient-to-br from-[#fff8f4] to-[#fbfbfa] p-5 sm:p-7">
        <ScopeCue>{snapshot.viewer.scopeLabel}</ScopeCue>
        <div className="mt-5 flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
          <div>
            <p className="text-sm font-semibold text-[#8a6a5d]">Organization overview</p>
            <h2 className="mt-1 max-w-2xl text-2xl font-bold tracking-[-0.03em] text-[#2c3440] sm:text-3xl">Keep every person, leader, and invitation in the right place.</h2>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-[#69717c]">Age groups are private boundaries. Leaders work only inside their assigned scope, while app admins can review the full organization.</p>
          </div>
          <button type="button" onClick={() => onNavigate("invitations")} className="inline-flex min-h-11 items-center justify-center gap-2 self-start rounded-2xl bg-[#a84f35] px-4 py-2.5 text-sm font-bold text-white shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#843a25] focus-visible:ring-offset-2 lg:self-auto"><MailIcon className="h-4 w-4" />Invite person</button>
        </div>
      </section>

      <section aria-label="Organization totals" className="grid gap-3 sm:grid-cols-3">
        <button type="button" onClick={() => onNavigate("people")} className="rounded-[20px] border border-[#ecece9] bg-white p-5 text-left shadow-[0_1px_3px_rgba(44,52,64,0.05)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8f5844]">
          <UsersIcon className="h-5 w-5 text-[#8e5a47]" /><strong className="mt-5 block text-3xl tracking-[-0.04em] text-[#2c3440]">{memberCount}</strong><span className="mt-1 flex items-center justify-between text-sm font-semibold text-[#737a84]">Active members <ChevronRightIcon className="h-4 w-4" /></span>
        </button>
        <button type="button" onClick={() => onNavigate("structure")} className="rounded-[20px] border border-[#ecece9] bg-white p-5 text-left shadow-[0_1px_3px_rgba(44,52,64,0.05)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8f5844]">
          <ShieldIcon className="h-5 w-5 text-[#8e5a47]" /><strong className="mt-5 block text-3xl tracking-[-0.04em] text-[#2c3440]">{leaderOpenings}</strong><span className="mt-1 flex items-center justify-between text-sm font-semibold text-[#737a84]">Leader openings <ChevronRightIcon className="h-4 w-4" /></span>
        </button>
        <button type="button" onClick={() => onNavigate("invitations")} className="rounded-[20px] border border-[#ecece9] bg-white p-5 text-left shadow-[0_1px_3px_rgba(44,52,64,0.05)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8f5844]">
          <MailIcon className="h-5 w-5 text-[#8e5a47]" /><strong className="mt-5 block text-3xl tracking-[-0.04em] text-[#2c3440]">{pendingInvites}</strong><span className="mt-1 flex items-center justify-between text-sm font-semibold text-[#737a84]">Pending invitations <ChevronRightIcon className="h-4 w-4" /></span>
        </button>
      </section>

      {leaderOpenings > 0 && (
        <button type="button" onClick={() => onNavigate("structure")} className="flex w-full items-start gap-3 rounded-[20px] border border-amber-200 bg-amber-50 p-4 text-left text-amber-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-700">
          <AlertIcon className="mt-0.5 h-5 w-5 shrink-0" />
          <span className="flex-1"><strong className="block text-sm">{leaderOpenings} {leaderOpenings === 1 ? "group needs" : "groups need"} a leader</strong><span className="mt-1 block text-sm leading-5 text-amber-800">Appoint leaders before sending group-scoped invitations.</span></span>
          <ChevronRightIcon className="mt-2 h-4 w-4" />
        </button>
      )}

      <section>
        <div className="mb-3 flex items-end justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[0.08em] text-[#9a786a]">Organization</p><h2 className="mt-1 text-xl font-bold tracking-[-0.02em]">Age groups</h2></div><button type="button" onClick={() => onNavigate("structure")} className="text-sm font-bold text-[#8a513c] underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8f5844]">Manage structure</button></div>
        <div className="grid gap-3 lg:grid-cols-3">
          {activeAgeGroups.map((ageGroup) => {
            const groups = ageGroup.groups.filter((item) => !item.archived);
            return (
              <button key={ageGroup.id} type="button" onClick={() => { onSelectAgeGroup(ageGroup.id); onNavigate("structure"); }} className="group rounded-[20px] border border-[#e5e6e3] bg-white p-5 text-left transition hover:border-[#d6ad9c] hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8f5844]">
                <div className="flex items-start justify-between"><span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#f7e8e1] text-[#8e5a47]"><LayersIcon className="h-5 w-5" /></span><ChevronRightIcon className="h-5 w-5 text-[#a1a6ad] transition group-hover:translate-x-0.5" /></div>
                <h3 className="mt-4 text-base font-bold text-[#2c3440]">{ageGroup.name}</h3>
                <p className="mt-1 text-sm text-[#747b85]">{ageGroup.memberCount} members · {groups.length} {groups.length === 1 ? "group" : "groups"}</p>
                <div className="mt-4 flex flex-wrap gap-1.5">{groups.slice(0, 3).map((group) => <span key={group.id} className="rounded-full bg-[#f2f3f1] px-2.5 py-1 text-xs font-semibold text-[#606873]">{group.name}</span>)}</div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
