import { z } from "zod";
import type {
  ActivityGroup,
  Project,
  ReportingDataset,
  TimelineEntry,
  TimelineRow,
  UserRole,
} from "@/types/domain";
import { formatMonthLabel, getWeekBucketBounds } from "@/lib/utils/date";
import {
  activityName,
  hierarchyName,
  plainDocument,
  type ExcelPeriod,
  type ParsedTimeline,
} from "./parser-boundary";

const choices = z.record(z.string().max(1024), z.string().max(1024));
export const importOptions = z.object({
  projects: choices.default({}),
  projectNames: choices.default({}),
  groups: choices.default({}),
  statuses: choices.default({}),
  activities: choices.default({}),
  useImported: z.array(z.string()).default([]),
  saveAliases: z.array(z.string()).default([]),
  markersAsOne: z.boolean().default(false),
  replace: z.boolean().default(false),
});
export type ImportOptions = z.infer<typeof importOptions>;
export const normalize = (s: string) =>
  s.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
export const aliasKey = (s: string) =>
  normalize(s)
    .replace(/[\s_:\-–—]+/gu, " ")
    .trim();
export function projectMatches(projects: Project[], label: string) {
  const key = aliasKey(label);
  const exact = projects.filter((p) =>
    [p.name, p.code, ...(p.aliases ?? [])].some((a) => aliasKey(a) === key),
  );
  if (exact.length) return exact;
  const prefix = label
    .normalize("NFKC")
    .trim()
    .split(/\s*[:–—]\s*|\s+-\s+/u);
  if (prefix.length < 2) return [];
  return projects.filter((p) =>
    [p.code, ...(p.aliases ?? [])].some(
      (a) => aliasKey(a) === aliasKey(prefix[0]!),
    ),
  );
}
export function defaultProjectSelection(
  projects: Project[],
  label: string,
  canCreate: boolean,
): string {
  const matches = projectMatches(projects, label);
  if (matches.length === 1 && !matches[0]!.isArchived) {
    return matches[0]!.id;
  }
  if (matches.length === 0 && canCreate) {
    return "new";
  }
  return "";
}
export function validateAliases(
  projects: Project[],
  projectId: string,
  aliases: string[],
) {
  const parsed = z
    .array(z.string().trim().min(1).max(250))
    .max(64)
    .parse(aliases);
  const keys = parsed.map(aliasKey);
  const taken = projects
    .filter((p) => p.id !== projectId)
    .flatMap((p) => [p.name, p.code, ...(p.aliases ?? [])])
    .map(aliasKey);
  if (
    keys.some((k) => !k || taken.includes(k)) ||
    new Set(keys).size !== keys.length
  )
    throw Error("Each alias must uniquely identify one project.");
  return parsed;
}
export const periodKey = (p: ExcelPeriod) =>
  `${p.year}-${String(p.month).padStart(2, "0")}-W${p.week}`;
const groupKey = (projectId: string, name: string) =>
  JSON.stringify([projectId, hierarchyName(name)]);
export function previousMappings(
  dataset: ReportingDataset,
  fingerprint: string,
) {
  const latest = dataset.importBatches.find(
    (b) => b.details?.fingerprint === fingerprint,
  );
  return latest?.details?.mappings;
}
export function planImport(
  base: ReportingDataset,
  book: ParsedTimeline,
  options: ImportOptions,
  role: UserRole,
  actor: string,
  batchId: string = crypto.randomUUID(),
) {
  // A row coordinate is reusable only within a byte-identical workbook.
  const previous = previousMappings(base, book.fingerprint);
  if (previous)
    options = {
      ...options,
      projects: { ...previous.projects, ...options.projects },
      groups: { ...previous.groups, ...options.groups },
      statuses: { ...previous.statuses, ...options.statuses },
      activities: { ...previous.activities, ...options.activities },
    };
  const groupMatches: Record<string, string> = {};
  const activityMatches: Record<string, string> = {};
  const activityGroups = [...(base.activityGroups ?? [])];
  const next: ReportingDataset = {
    ...base,
    projects: [...base.projects],
    statuses: [...base.statuses],
    activityGroups,
    timelineRows: [...base.timelineRows],
    timelineEntries: [...base.timelineEntries],
    importBatches: [...base.importBatches],
  };
  const issues = [...book.errors],
    skipped: string[] = [],
    removals: string[] = [];
  const conflicts: {
    key: string;
    existing: string;
    incoming: string;
    label: string;
    reason?: string;
  }[] = [];
  const ambiguous: {
    row: number;
    label: string;
    reason: string;
    candidates: { id: string; label: string; used: boolean }[];
  }[] = [];
  const groupConflicts: {
    row: number;
    label: string;
    selected?: string;
    candidates: ActivityGroup[];
  }[] = [];
  const counts = {
    projectsCreated: 0,
    projectsMatched: 0,
    groupsCreated: 0,
    groupsMatched: 0,
    activitiesCreated: 0,
    activitiesUpdated: 0,
    activitiesUnchanged: 0,
    cellsCreated: 0,
    cellsUpdated: 0,
    cellsUnchanged: 0,
    cellsRemoved: 0,
    notesImported: 0,
    commentsImported: 0,
    statusesCreated: 0,
    aliasesSaved: 0,
  };
  const now = new Date().toISOString();
  const admin = role === "administrator";
  if (role === "management_viewer") issues.push("Editing permission required.");
  const projectIds = new Map<string, string>();
  const groupIds = new Map<string, string | null>();
  const statusIds = new Map<string, string | null>();
  const matchedRows = new Set<string>();
  const retained = new Set<string>();
  const approvedRemovals = new Set<string>();
  const recordedTime = new Set(base.timeEntries.map((entry) => entry.entryId));
  const projectsById = new Map(
    base.projects.map((project) => [project.id, project]),
  );
  const rowsById = new Map(base.timelineRows.map((row) => [row.id, row]));
  const existingGroups = new Map(
    activityGroups.map((group) => [group.id, group.name]),
  );
  const groupsByName = new Map<string, ActivityGroup[]>();
  for (const group of activityGroups) {
    const key = groupKey(group.projectId, group.name);
    const candidates = groupsByName.get(key) ?? [];
    candidates.push(group);
    groupsByName.set(key, candidates);
  }
  const hasProtectedHistory = (entry: TimelineEntry) =>
    Boolean(
      entry.linkedKlaarinTaskId ||
      entry.klaarinTaskId ||
      recordedTime.has(entry.id),
    );
  const coverage: { startDate: string; endDate: string }[] = [];
  for (const period of [...book.periods].sort((a, b) =>
    periodKey(a).localeCompare(periodKey(b)),
  )) {
    const { startDate, endDate } = getWeekBucketBounds(
      period.year,
      period.month,
      period.week,
    );
    const previous = coverage.at(-1);
    if (
      previous &&
      Date.parse(startDate) - Date.parse(previous.endDate) <= 86_400_000
    )
      previous.endDate = endDate;
    else coverage.push({ startDate, endDate });
  }
  function canRemove(entry: TimelineEntry) {
    if (entry.source !== "excel" || hasProtectedHistory(entry)) return false;
    return coverage.some(
      (range) =>
        range.startDate <= entry.startDate && entry.endDate <= range.endDate,
    );
  }
  const describeRow = (row: TimelineRow) =>
    [
      row.groupId
        ? (existingGroups.get(row.groupId) ?? "Activity group")
        : "No activity group",
      row.name,
    ].join(" / ");
  const describeWeek = (period: ExcelPeriod) =>
    `${formatMonthLabel(period.year, period.month)} · Week ${period.week}`;

  const periods = new Set(book.periods.map(periodKey));
  const requested = new Set(options.useImported);
  const order = new Map<string, number>();
  const originalEntries = new Set(
    base.timelineEntries.map((entry) => entry.id),
  );
  for (const r of base.timelineRows)
    order.set(r.projectId, Math.max(order.get(r.projectId) ?? 0, r.order));
  for (const source of book.projects) {
    const match = projectMatches(next.projects, source);
    const selected =
      options.projects[source] ??
      defaultProjectSelection(next.projects, source, admin);
    if (selected === "skip") {
      skipped.push(`Skipped project ${source} and its activities by request.`);
      continue;
    }
    let p = next.projects.find((p) => p.id === selected);
    if (selected === "new" && admin) {
      const name = (options.projectNames[source] ?? source).trim();
      if (
        !name ||
        name.length > 250 ||
        projectMatches(next.projects, name).length
      ) {
        issues.push(`Choose a unique project name for ${source}.`);
        continue;
      }
      p = {
        id: crypto.randomUUID(),
        code: name,
        name,
        aliases: [],
        department: "IT Department",
        status: "active",
        integrationMode: "standalone",
        klaarinProjectId: null,
        primarySource: "excel",
        syncStartDate: null,
        lastUpdatedAt: now,
        inMasterTimeline: true,
        importOrder: next.projects.length,
      };
      if (
        options.saveAliases.includes(source) &&
        aliasKey(source) !== aliasKey(name)
      ) {
        try {
          p.aliases = validateAliases(next.projects, p.id, [source]);
          counts.aliasesSaved++;
        } catch {
          issues.push(`Conflicting project alias: ${source}.`);
        }
      }
      next.projects.push(p);
      counts.projectsCreated++;
    } else if (p && !p.isArchived) {
      counts.projectsMatched++;
      const changes: Partial<Project> = {};
      if (!options.replace && p.inMasterTimeline === false) {
        if (!admin)
          issues.push(`An administrator must add ${p.name} to the timeline.`);
        changes.inMasterTimeline = true;
      }
      if (
        options.saveAliases.includes(source) &&
        !(p.aliases ?? []).some((a) => aliasKey(a) === aliasKey(source))
      ) {
        if (!admin)
          issues.push("Administrator permission required to save aliases.");
        try {
          changes.aliases = validateAliases(next.projects, p.id, [
            ...(p.aliases ?? []),
            source.trim(),
          ]);
          counts.aliasesSaved++;
        } catch {
          issues.push(`Conflicting project alias: ${source}.`);
        }
      }
      if (Object.keys(changes).length)
        next.projects[next.projects.indexOf(p)] = { ...p, ...changes };
    } else {
      issues.push(
        match.length > 1
          ? `Ambiguous project match for ${source.trim()}. Select an existing project or create a new one.`
          : `Resolve project: ${source.trim()}.`,
      );
      continue;
    }
    projectIds.set(source.trim(), p.id);
  }
  if (!projectIds.size) issues.push("Select at least one project to import.");
  const resolvedProjects = new Map(
    next.projects.map((project) => [project.id, project.name]),
  );
  for (const g of book.groups) {
    const projectId = projectIds.get(g.project.trim());
    if (!projectId) continue;
    const key = groupKey(projectId, g.name);
    if (!groupIds.has(key)) {
      const candidates = groupsByName.get(key) ?? [];
      let group: ActivityGroup | undefined;
      if (candidates.length > 1) {
        group = candidates.find(
          (candidate) => candidate.id === options.groups[String(g.row)],
        );
        const label = `${resolvedProjects.get(projectId)} / ${g.name}`;
        groupConflicts.push({
          row: g.row,
          label,
          selected: group?.id,
          candidates,
        });
        if (!group)
          issues.push(
            `Row ${g.row} — ${label}. Select one of the ${candidates.length} existing groups in Activity Group Mapping.`,
          );
      } else if (candidates.length === 1) {
        group = candidates[0];
      } else {
        group = {
          id: crypto.randomUUID(),
          projectId,
          name: g.name,
          order: g.row,
        };
        activityGroups.push(group);
        counts.groupsCreated++;
      }
      if (group && candidates.length) counts.groupsMatched++;
      // Cache unresolved matches as well so all repeated headers share this decision.
      groupIds.set(key, group?.id ?? null);
    }
    const groupId = groupIds.get(key);
    if (groupId) groupMatches[String(g.row)] = groupId;
  }
  for (const raw of new Set(
    book.activities
      .filter((a) => projectIds.has(a.project.trim()))
      .map((a) => a.status.trim())
      .filter(Boolean),
  )) {
    const suggestion = suggestedStatus(base, raw);
    const selected = options.statuses[raw] ?? suggestion;
    let status = next.statuses.find((s) => !s.isArchived && s.id === selected);
    if (selected === "new" && admin) {
      status = next.statuses.find((s) => normalize(s.name) === normalize(raw));
      if (!status) {
        status = {
          id: crypto.randomUUID(),
          name: raw,
          colorHex: "#71717A",
          order: 1 + Math.max(0, ...next.statuses.map((s) => s.order)),
        };
        next.statuses.push(status);
        counts.statusesCreated++;
      }
    }
    if ((!status || status.isArchived) && selected !== "none")
      issues.push(`Resolve status: ${raw}.`);
    statusIds.set(raw, status?.id ?? null);
  }
  const selectedProjects = new Set(projectIds.values());
  const baseline = new Map<string, TimelineEntry[]>();
  for (const e of base.timelineEntries.filter((e) => e.source === "excel")) {
    const key = e.rowId + ":" + periodKey(e);
    baseline.set(key, [...(baseline.get(key) ?? []), e]);
  }
  const updates = new Map<string, TimelineEntry>();
  for (const a of book.activities) {
    const projectId = projectIds.get(a.project.trim());
    if (!projectId) continue;
    const groupId = a.group ? groupIds.get(groupKey(projectId, a.group)) : null;
    if (groupId === undefined) {
      issues.push(
        `Row ${a.row} — ${resolvedProjects.get(projectId)} / ${a.group}. The activity group header could not be resolved.`,
      );
      continue;
    }
    if (a.group && !groupId) continue;
    const name = hierarchyName(a.name);
    const sameName = base.timelineRows.filter(
      (r) =>
        r.projectId === projectId &&
        (hierarchyName(activityName(r.name)) === name ||
          (r.excelSource &&
            hierarchyName(activityName(r.excelSource.label)) === name)),
    );
    const exact = sameName.filter((r) => (r.groupId ?? null) === groupId);
    const rowKey = String(a.row);
    const selection = options.activities[rowKey];
    const saved =
      selection && selection === previous?.activities[rowKey]
        ? rowsById.get(selection)
        : undefined;
    if (
      saved &&
      saved.projectId === projectId &&
      (saved.groupId ?? null) === groupId &&
      !exact.includes(saved)
    )
      exact.push(saved);
    const candidates = exact.length
      ? exact
      : sameName.filter((r) => !r.groupId && !r.excelSource);
    const rowLabel = `${resolvedProjects.get(projectId)} / ${a.group ?? "No activity group"} / ${a.name}`;
    let row = candidates.find((candidate) => candidate.id === selection);
    if (!selection && exact.length === 1) row = exact[0];
    const used = row && matchedRows.has(row.id);
    const needsChoice = candidates.length > 0 && (!row || used);
    if (
      needsChoice ||
      candidates.length > 1 ||
      (candidates.length > 0 && !exact.length)
    ) {
      const reason = candidates.every((candidate) =>
        matchedRows.has(candidate.id),
      )
        ? "All matching activities have already been assigned to another workbook row."
        : exact.length > 1
          ? "Several activities share this name in the same group."
          : !exact.length
            ? "A same-name activity exists without a group. Review whether it belongs to this workbook group."
            : "The selected activity is no longer available for this workbook row.";
      ambiguous.push({
        row: a.row,
        label: rowLabel,
        reason,
        candidates: candidates.map((candidate) => ({
          id: candidate.id,
          label: `${describeRow(candidate)} · ${{ excel: "Excel", manual: "Manual", klaarin: "Klaarin" }[candidate.source]} · activity order ${candidate.order}`,
          used: matchedRows.has(candidate.id),
        })),
      });
    }
    if (needsChoice && selection !== "new") {
      issues.push(
        `Choose an activity match for ${rowLabel} (Excel row ${a.row}).`,
      );
      continue;
    }
    const existing = row;
    const isAdditionalRequest = a.name === "Additional Request";
    const statusId = statusIds.get(a.status.trim()) ?? null;
    const source = {
      worksheet: book.worksheet,
      row: a.row,
      project: a.project,
      label: a.label,
      status: a.status,
      mappedStatusId: statusId,
    };
    if (!row) {
      const position = (order.get(projectId) ?? 0) + 1;
      order.set(projectId, position);
      row = {
        id: crypto.randomUUID(),
        projectId,
        name: a.name,
        order: position,
        source: "excel",
        isAdditionalRequest,
        statusId,
        groupId,
        excelSource: source,
      };
    } else row = { ...row, groupId, excelSource: source };
    activityMatches[rowKey] = row.id;
    matchedRows.add(row.id);
    function acceptField(
      field: string,
      before: string,
      after: string,
      protectedField: boolean,
    ) {
      if (!existing || !protectedField) return true;
      const key = a.row + "-" + field;
      conflicts.push({
        key,
        label: `${rowLabel} · Activity ${field}`,
        existing: before,
        incoming: after,
      });
      if (!requested.has(key)) {
        skipped.push(`${rowLabel} · Kept existing ${field}.`);
        return false;
      }
      return true;
    }
    if (
      a.status.trim() &&
      row.statusId !== statusId &&
      acceptField(
        "status",
        base.statuses.find((s) => s.id === row!.statusId)?.name ?? "Unassigned",
        next.statuses.find((s) => s.id === statusId)?.name ?? "Unassigned",
        Boolean(row.statusId || existing?.excelSource),
      )
    )
      row.statusId = statusId;
    if (
      a.notes.trim() &&
      a.notes !== row.notes &&
      acceptField(
        "notes",
        row.notes ?? "",
        a.notes,
        Boolean(row.notes || row.notesJson || row.notesUpdatedAt),
      )
    ) {
      row.notes = a.notes;
      row.notesJson = plainDocument(a.notes);
      row.notesHtml = null;
      row.notesUpdatedAt = now;
      row.notesUpdatedBy = actor;
      counts.notesImported++;
    }
    if (!existing) {
      next.timelineRows.push(row);
      counts.activitiesCreated++;
    } else if (!equivalent(existing, row)) {
      next.timelineRows[next.timelineRows.indexOf(existing)] = row;
      counts.activitiesUpdated++;
    } else counts.activitiesUnchanged++;
    for (const c of a.cells) {
      const matches = baseline.get(row.id + ":" + periodKey(c)) ?? [];
      const old = matches.find((entry) => entry.excel);
      const historical = matches.filter((entry) => !entry.excel);
      if (historical.length && !options.replace) {
        const key = "baseline-" + c.address;
        const label = `${rowLabel} · ${describeWeek(c)}`;
        conflicts.push({
          key,
          label,
          existing: historical.map((entry) => entry.title).join(", "),
          incoming: String(
            c.raw ??
              (c.comments.length ? "Weekly comment" : "Scheduled marker"),
          ),
          reason: historical.some((entry) => !canRemove(entry))
            ? "Linked history and records spanning weeks outside this import are preserved. You can still import the workbook cell."
            : undefined,
        });
        if (!requested.has(key)) {
          skipped.push(`${label} · Kept existing historical records.`);
          continue;
        }
        for (const entry of historical) {
          if (canRemove(entry)) approvedRemovals.add(entry.id);
          else skipped.push(`${label} · Preserved ${entry.title}.`);
        }
      }
      if (old) retained.add(old.id);
      const excel = {
        ...c,
        count: c.count ?? (options.markersAsOne ? 1 : null),
        worksheet: book.worksheet,
        createdAt: old?.excel?.createdAt ?? now,
      };
      if (old && equivalent(old.excel, excel)) {
        counts.cellsUnchanged++;
        continue;
      }
      const bounds = getWeekBucketBounds(c.year, c.month, c.week);
      const entry: TimelineEntry = {
        ...old,
        id: old?.id ?? crypto.randomUUID(),
        projectId,
        rowId: row.id,
        source: "excel",
        klaarinTaskId: old?.klaarinTaskId ?? null,
        linkedKlaarinTaskId: old?.linkedKlaarinTaskId ?? null,
        title: old?.title ?? row.name,
        year: c.year,
        month: c.month,
        week: c.week,
        startDate: bounds.startDate,
        endDate: bounds.endDate,
        status: old?.status ?? "active",
        isPlanned: old?.isPlanned ?? false,
        assigneeId: old?.assigneeId ?? null,
        estimatedHours: old?.estimatedHours ?? null,
        actualHours: old?.actualHours ?? null,
        isAdditionalRequest,
        excel,
        importBatchId: batchId,
        updatedAt: now,
      };
      if (old) {
        updates.set(old.id, entry);
        counts.cellsUpdated++;
      } else {
        next.timelineEntries.push(entry);
        counts.cellsCreated++;
      }
      counts.commentsImported += c.comments.length;
    }
  }
  next.timelineEntries = next.timelineEntries
    .filter((entry) => {
      if (
        !originalEntries.has(entry.id) ||
        retained.has(entry.id) ||
        entry.source !== "excel" ||
        issues.length > 0
      )
        return true;
      const inScope =
        selectedProjects.has(entry.projectId) && periods.has(periodKey(entry));
      if (!inScope || (!options.replace && !approvedRemovals.has(entry.id)))
        return true;
      const row = rowsById.get(entry.rowId);
      const label = [
        projectsById.get(entry.projectId)?.name,
        row ? describeRow(row) : entry.title,
        describeWeek(entry),
      ]
        .filter(Boolean)
        .join(" · ");
      if (!canRemove(entry)) {
        if (options.replace)
          skipped.push(`${label} · Preserved ${entry.title}.`);
        return true;
      }
      removals.push(
        [
          label,
          row && row.name !== entry.title ? entry.title : "",
          entry.excel ? `Source cell ${entry.excel.address}` : "",
          `Entry ID ${entry.id}`,
        ]
          .filter(Boolean)
          .join(" · "),
      );
      counts.cellsRemoved++;
      return false;
    })
    .map((entry) => updates.get(entry.id) ?? entry);
  const range = [...periods].sort();
  const batch = {
    id: batchId,
    fileName: book.fileName,
    importedAt: now,
    importedBy: actor,
    rowCount: book.activities.length,
    commentFormatSupport: ["note", "threaded"] as ("note" | "threaded")[],
    status: "baseline_loaded" as const,
    details: {
      mappings: {
        projects: Object.fromEntries(
          book.projects.flatMap((p) =>
            projectIds.has(p.trim()) ? [[p, projectIds.get(p.trim())!]] : [],
          ),
        ),
        groups: groupMatches,
        statuses: Object.fromEntries(
          [...statusIds].map(([raw, id]) => [raw, id ?? "none"]),
        ),
        activities: activityMatches,
      },
      projectIds: [...projectIds.values()],
      fingerprint: book.fingerprint,
      worksheet: book.worksheet,
      start: range[0]!,
      end: range.at(-1)!,
      counts,
      warnings: book.warnings.length,
      conflicts: conflicts.length,
    },
  };
  next.importBatches.unshift(batch);
  return {
    next,
    batch,
    counts,
    issues,
    conflicts,
    ambiguous,
    groupConflicts,
    skipped,
    removals,
    replacesSavedData: options.replace || counts.cellsUpdated > 0 || removals.length > 0,
    scope: { projectIds: [...selectedProjects], periods: book.periods },
    projectNames: [...selectedProjects].map((id) => resolvedProjects.get(id)!),
  };
}

// PostgreSQL jsonb can return keys in a different order.
export function equivalent(a: unknown, b: unknown): boolean {
  const sorted = (_key: string, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v).sort(([l], [r]) => l.localeCompare(r)),
        )
      : v;
  return JSON.stringify(a, sorted) === JSON.stringify(b, sorted);
}
export function suggestedStatus(dataset: ReportingDataset, raw: string) {
  const key = normalize(raw) === "progress" ? "on progress" : normalize(raw);
  return (
    dataset.statuses.find((s) => !s.isArchived && normalize(s.name) === key)
      ?.id ?? "new"
  );
}
