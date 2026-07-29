import { ArchiveIcon, LayersIcon, PlusIcon, UserCogIcon, UsersIcon } from "./icons";
import { buttonPrimary, buttonSecondary, EmptyState, ScopeCue } from "./ui";
import type { AgeGroupRecord, MemberTitle } from "./types";

export type ArchiveTarget = {
  kind: "age-group" | "group" | "unit";
  id: string;
  name: string;
  context: string;
  memberCount: number;
  leaderCount: number;
};

export type EditStructureTarget = {
  kind: "age-group" | "group" | "unit";
  id: string;
  name: string;
};

export type LeaderTarget = {
  role: "group_leader" | "unit_leader";
  groupId: string;
  unitId?: string;
};

const TITLE_LABELS: Record<MemberTitle, string> = {
  pastor: "P.",
  elder: "E.",
  missionary: "M.",
  deacon: "D.",
  brother: "B.",
  sister: "S.",
};

function leaderName(title: MemberTitle | undefined, name: string | undefined) {
  if (!name) return null;
  return title ? `${TITLE_LABELS[title]} ${name}` : name;
}

export function StructurePanel({
  ageGroups,
  selectedAgeGroupId,
  viewerRole,
  viewerGroupId,
  onSelectAgeGroup,
  onAdd,
  onEdit,
  onAppoint,
  onArchive,
  onDelete,
  onRestore,
}: {
  ageGroups: AgeGroupRecord[];
  selectedAgeGroupId: string;
  viewerRole: "app_admin" | "group_leader" | "unit_leader";
  viewerGroupId?: string;
  onSelectAgeGroup: (id: string) => void;
  onAdd: (kind: "age-group" | "group" | "unit", context?: { ageGroupId?: string; groupId?: string; contextLabel?: string }) => void;
  onEdit: (target: EditStructureTarget) => void;
  onAppoint: (target: LeaderTarget) => void;
  onArchive: (target: ArchiveTarget) => void;
  onDelete: (target: ArchiveTarget) => void;
  onRestore: (target: Pick<ArchiveTarget, "kind" | "id" | "name">) => void;
}) {
  const activeAgeGroups = ageGroups.filter((item) => !item.archived);
  const selected = activeAgeGroups.find((item) => item.id === selectedAgeGroupId) ?? activeAgeGroups[0];
  const isAdmin = viewerRole === "app_admin";
  const canManageGroup = (groupId: string) =>
    isAdmin || (viewerRole === "group_leader" && viewerGroupId === groupId);
  const archived = ageGroups.flatMap((ageGroup) => [
    ...(ageGroup.archived ? [{ kind: "age-group" as const, id: ageGroup.id, name: ageGroup.name, parentArchived: false }] : []),
    ...ageGroup.groups.flatMap((group) => [
      ...(group.archived ? [{ kind: "group" as const, id: group.id, name: group.name, parentArchived: Boolean(ageGroup.archived) }] : []),
      ...group.units
        .filter((unit) => unit.archived)
        .map((unit) => ({ kind: "unit" as const, id: unit.id, name: unit.name, parentArchived: Boolean(ageGroup.archived || group.archived) })),
    ]),
  ]);

  if (!selected) {
    return (
      <div className="space-y-5">
        <EmptyState
          title="No active age groups"
          body="Add an age group or restore one from Archived records."
          action={isAdmin ? <button type="button" onClick={() => onAdd("age-group")} className={buttonPrimary}><PlusIcon className="h-4 w-4" />Add age group</button> : undefined}
        />
        <ArchivedRecords records={archived} onRestore={onRestore} />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <section className="rounded-[22px] border border-[#e9e4e0] bg-[#fff8f4] p-5">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div><ScopeCue>{isAdmin ? "App admin · all age groups" : "Group leader · assigned group controls"}</ScopeCue><h2 className="mt-4 text-2xl font-bold tracking-[-0.03em]">Organization structure</h2><p className="mt-2 max-w-2xl text-sm leading-6 text-[#6d747e]">Use the labeled Edit actions to rename structure or manage each leader. Archived records remain restorable below.</p></div>
          {isAdmin && <button type="button" onClick={() => onAdd("age-group")} className={buttonPrimary}><PlusIcon className="h-4 w-4" />Add age group</button>}
        </div>
      </section>

      <div className="flex gap-2 overflow-x-auto pb-1" role="list" aria-label="Choose age group">
        {activeAgeGroups.map((ageGroup) => <button key={ageGroup.id} type="button" onClick={() => onSelectAgeGroup(ageGroup.id)} aria-pressed={selected.id === ageGroup.id} className={`min-h-11 shrink-0 rounded-full border px-4 py-2 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#843a25] ${selected.id === ageGroup.id ? "border-[#a84f35] bg-[#a84f35] text-white" : "border-[#dedfdc] bg-white text-[#5f6671]"}`}>{ageGroup.name}</button>)}
      </div>

      <section className="rounded-[22px] border border-[#e6e7e4] bg-white p-4 sm:p-5">
        <div className="flex flex-col justify-between gap-3 border-b border-[#eeeeeb] pb-4 sm:flex-row sm:items-center">
          <div className="flex items-center gap-3"><span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#f5e6df] text-[#8e5a47]"><LayersIcon className="h-5 w-5" /></span><div><h2 className="text-lg font-bold">{selected.name}</h2><p className="text-sm text-[#737a84]">{selected.memberCount} members · {selected.groups.filter((item) => !item.archived).length} active groups</p></div></div>
          {isAdmin && <div className="flex flex-wrap gap-2"><button type="button" onClick={() => onEdit({ kind: "age-group", id: selected.id, name: selected.name })} className={buttonSecondary}>Edit age group</button><button type="button" onClick={() => onAdd("group", { ageGroupId: selected.id, contextLabel: selected.name })} className={buttonSecondary}><PlusIcon className="h-4 w-4" />Add group</button><button type="button" onClick={() => onArchive({ kind: "age-group", id: selected.id, name: selected.name, context: "Age group", memberCount: selected.memberCount, leaderCount: selected.groups.filter((group) => group.leaderName).length })} className="inline-flex min-h-11 items-center gap-2 rounded-2xl px-3 text-sm font-bold text-[#8a513c] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8f5844]"><ArchiveIcon className="h-4 w-4" />Archive</button><button type="button" onClick={() => onDelete({ kind: "age-group", id: selected.id, name: selected.name, context: "Age group", memberCount: selected.memberCount, leaderCount: selected.groups.filter((group) => group.leaderName).length })} className="min-h-11 rounded-xl px-3 text-sm font-bold text-rose-700">Delete</button></div>}
        </div>

        <div className="mt-4 space-y-3">
          {selected.groups.filter((group) => !group.archived).length === 0 ? <EmptyState title="This age group has no groups" body="Add the first group to begin placing members and assigning leaders." action={isAdmin ? <button type="button" onClick={() => onAdd("group", { ageGroupId: selected.id, contextLabel: selected.name })} className={buttonPrimary}><PlusIcon className="h-4 w-4" />Add first group</button> : undefined} /> : selected.groups.filter((group) => !group.archived).map((group) => (
            <article key={group.id} className="rounded-[20px] border border-[#e6e7e4] bg-[#fbfbfa] p-4">
              <div className="flex flex-col justify-between gap-3 md:flex-row md:items-start">
                <div><div className="flex flex-wrap items-center gap-2"><h3 className="font-bold text-[#2c3440]">{group.name}</h3>{!group.leaderName && <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-800">Leader needed</span>}</div><p className="mt-1 text-sm text-[#727984]">{group.memberCount} members · {group.units.filter((unit) => !unit.archived).length} units</p><p className="mt-2 flex items-center gap-2 text-sm font-semibold text-[#4e5661]"><UserCogIcon className="h-4 w-4 text-[#9a654f]" />{leaderName(group.leaderTitle, group.leaderName) ?? "No group leader appointed"}</p></div>
                <div className="flex flex-wrap gap-2">{isAdmin && <><button type="button" onClick={() => onEdit({ kind: "group", id: group.id, name: group.name })} className={buttonSecondary}>Edit group</button><button type="button" onClick={() => onAppoint({ role: "group_leader", groupId: group.id })} className={buttonSecondary}><UserCogIcon className="h-4 w-4" />Edit leader</button></>}{canManageGroup(group.id) && <button type="button" onClick={() => onAdd("unit", { ageGroupId: selected.id, groupId: group.id, contextLabel: `${selected.name} · ${group.name}` })} className={buttonSecondary}><PlusIcon className="h-4 w-4" />Add unit</button>}{isAdmin && <><button type="button" onClick={() => onArchive({ kind: "group", id: group.id, name: group.name, context: selected.name, memberCount: group.memberCount, leaderCount: group.leaderName ? 1 : 0 })} className="inline-flex min-h-11 items-center gap-2 rounded-2xl px-3 text-sm font-bold text-[#8a513c] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8f5844]"><ArchiveIcon className="h-4 w-4" />Archive</button><button type="button" onClick={() => onDelete({ kind: "group", id: group.id, name: group.name, context: selected.name, memberCount: group.memberCount, leaderCount: group.leaderName ? 1 : 0 })} className="min-h-11 rounded-xl px-3 text-sm font-bold text-rose-700">Delete</button></>}</div>
              </div>
              <div className="mt-4 grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                {group.units.filter((unit) => !unit.archived).map((unit) => <div key={unit.id} className="min-h-[112px] rounded-2xl border border-[#e4e5e2] bg-white p-3"><div className="flex items-start gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#f2f3f1] text-[#68717c]"><UsersIcon className="h-4 w-4" /></span><div className="min-w-0 flex-1"><p className="truncate text-sm font-bold">{unit.name}</p><p className="mt-0.5 truncate text-xs text-[#7a818a]">{unit.memberCount} members · {leaderName(unit.leaderTitle, unit.leaderName) ?? "Leader not assigned"}</p></div></div>{canManageGroup(group.id) && <div className="mt-3 flex flex-wrap gap-2"><button type="button" onClick={() => onEdit({ kind: "unit", id: unit.id, name: unit.name })} className={buttonSecondary}>Edit unit</button><button type="button" onClick={() => onAppoint({ role: "unit_leader", groupId: group.id, unitId: unit.id })} className={buttonSecondary}>Edit leader</button><button type="button" onClick={() => onArchive({ kind: "unit", id: unit.id, name: unit.name, context: `${selected.name} · ${group.name}`, memberCount: unit.memberCount, leaderCount: unit.leaderName ? 1 : 0 })} className="min-h-11 rounded-xl px-3 text-sm font-bold text-[#8a513c] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8f5844]">Archive</button><button type="button" onClick={() => onDelete({ kind: "unit", id: unit.id, name: unit.name, context: `${selected.name} · ${group.name}`, memberCount: unit.memberCount, leaderCount: unit.leaderName ? 1 : 0 })} className="min-h-11 rounded-xl px-3 text-sm font-bold text-rose-700">Delete</button></div>}</div>)}
                {group.units.filter((unit) => !unit.archived).length === 0 && canManageGroup(group.id) && <button type="button" onClick={() => onAdd("unit", { ageGroupId: selected.id, groupId: group.id, contextLabel: `${selected.name} · ${group.name}` })} className="min-h-[82px] rounded-2xl border border-dashed border-[#d6d7d4] bg-white px-4 text-left text-sm font-semibold text-[#6d747e] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8f5844]">No units yet. Add the first unit.</button>}
              </div>
            </article>
          ))}
        </div>
      </section>

      <ArchivedRecords records={archived} onRestore={onRestore} />
    </div>
  );
}

function ArchivedRecords({
  records,
  onRestore,
}: {
  records: Array<{ kind: "age-group" | "group" | "unit"; id: string; name: string; parentArchived: boolean }>;
  onRestore: (target: Pick<ArchiveTarget, "kind" | "id" | "name">) => void;
}) {
  return (
    <section className="rounded-[22px] border border-[#e6e7e4] bg-white p-4 sm:p-5">
      <h2 className="text-lg font-bold">Archived records</h2>
      <p className="mt-1 text-sm text-[#737a84]">Restore parents before their groups or units.</p>
      {records.length === 0 ? <p className="mt-4 rounded-2xl bg-[#f6f6f4] p-4 text-sm text-[#6d747e]">No archived records.</p> : <div className="mt-4 divide-y divide-[#eeeeeb]">{records.map((record) => <div key={`${record.kind}-${record.id}`} className="flex items-center justify-between gap-3 py-3"><div><p className="text-sm font-bold">{record.name}</p><p className="text-xs capitalize text-[#7a818a]">{record.kind.replace("-", " ")}</p></div><button type="button" disabled={record.parentArchived} title={record.parentArchived ? "Restore the parent first" : undefined} onClick={() => onRestore(record)} className={buttonSecondary}>{record.parentArchived ? "Parent first" : "Restore"}</button></div>)}</div>}
    </section>
  );
}
