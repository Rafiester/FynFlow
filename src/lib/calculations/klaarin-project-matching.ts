import { aliasKey } from "@/features/excel/import-plan";
import type {
  KlaarinExternalProjectRow,
  KlaarinProjectDirectoryItem,
  KlaarinProjectDirectorySummary,
  KlaarinProjectSyncRun,
  ProjectMappingStatus,
  ProjectSourceClassification,
  ProjectSuggestedMatch,
  WorkspaceProjectMappingSummary,
} from "@/features/klaarin/project-directory-model";
import type { DataSource } from "@/types/domain";

export interface MatchingWorkspaceProjectInput {
  id: string;
  code: string;
  name: string;
  aliases: string[];
  primarySource: DataSource;
  inMasterTimeline: boolean;
  isArchived: boolean;
}

export interface MatchingApprovedLinkInput {
  project_id: string;
  external_project_id: number;
  external_project_name: string;
  approved_at: string;
}

const TOKEN_STOPWORDS = new Set(["the", "and", "for", "with", "project", "phase", "sample", "pt"]);

export function deriveProjectSourceClassification(
  primarySource: DataSource,
  isLinkedToKlaarin: boolean,
): ProjectSourceClassification {
  if (primarySource === "klaarin") return "Klaarin";
  if (primarySource === "excel") return isLinkedToKlaarin ? "Excel + Klaarin" : "Excel";
  return isLinkedToKlaarin ? "Manual + Klaarin" : "Manual";
}

export function isExternalProjectArchivedOrUnavailable(row: Pick<KlaarinExternalProjectRow, "status" | "is_unavailable">): boolean {
  if (row.is_unavailable) return true;
  const norm = (row.status ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  return norm === "archived" || norm === "deleted";
}

function tokenizeName(raw: string): string[] {
  return raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\[[^\]]+\]/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 0 && !TOKEN_STOPWORDS.has(token));
}

function acronymOf(raw: string): string {
  const tokens = tokenizeName(raw);
  if (tokens.length < 2) return "";
  return tokens.map((t) => t[0]).join("");
}

function splitNamePrefixes(raw: string): string[] {
  return raw
    .normalize("NFKC")
    .trim()
    .split(/\s*[:–—]\s*|\s+-\s+/u)
    .map((part) => aliasKey(part))
    .filter((part) => part.length > 0);
}

function normalizeCandidateMatch(
  externalName: string,
  projects: MatchingWorkspaceProjectInput[],
): ProjectSuggestedMatch | null {
  const extKey = aliasKey(externalName);
  const extPrefixes = splitNamePrefixes(externalName);
  const eligible = projects.filter((p) => !p.isArchived);
  if (!eligible.length || !extKey) return null;

  // Priority 2: Explicit aliases configured by Workspace Admins
  const aliasMatches = eligible.filter((p) =>
    p.aliases.some((alias) => {
      const key = aliasKey(alias);
      return key === extKey || (extPrefixes.length >= 2 && extPrefixes.includes(key));
    }),
  );
  if (aliasMatches.length === 1) {
    const target = aliasMatches[0]!;
    return {
      projectId: target.id,
      projectName: target.name,
      projectCode: target.code,
      matchType: "alias",
      requiresConfirmation: true,
      reason: "Matched configured workspace project alias.",
      ambiguousCandidates: [],
    };
  }
  if (aliasMatches.length > 1) {
    return {
      projectId: aliasMatches[0]!.id,
      projectName: aliasMatches[0]!.name,
      projectCode: aliasMatches[0]!.code,
      matchType: "alias",
      requiresConfirmation: true,
      reason: `Ambiguous match across ${aliasMatches.length} workspace aliases; choose manually.`,
      ambiguousCandidates: aliasMatches.map((m) => ({
        projectId: m.id,
        projectName: m.name,
        reason: "Configured alias",
      })),
    };
  }

  // Priority 3: Exact normalized project name or project code
  const exactMatches = eligible.filter((p) => {
    const nameKey = aliasKey(p.name);
    const codeKey = aliasKey(p.code);
    return (
      nameKey === extKey ||
      codeKey === extKey ||
      (extPrefixes.length >= 2 && (extPrefixes.includes(nameKey) || extPrefixes.includes(codeKey)))
    );
  });
  if (exactMatches.length === 1) {
    const target = exactMatches[0]!;
    return {
      projectId: target.id,
      projectName: target.name,
      projectCode: target.code,
      matchType: "exact_name",
      requiresConfirmation: true,
      reason: "Exact normalized project name or code match.",
      ambiguousCandidates: [],
    };
  }
  if (exactMatches.length > 1) {
    return {
      projectId: exactMatches[0]!.id,
      projectName: exactMatches[0]!.name,
      projectCode: exactMatches[0]!.code,
      matchType: "exact_name",
      requiresConfirmation: true,
      reason: "Multiple local projects share normalized name/code; choose manually.",
      ambiguousCandidates: exactMatches.map((m) => ({
        projectId: m.id,
        projectName: m.name,
        reason: "Normalized name/code",
      })),
    };
  }

  // Priority 4: Deterministic similarity / acronym overlap (always manual confirmation)
  const extTokens = tokenizeName(externalName);
  const extAcronym = acronymOf(externalName);
  const similar: { project: MatchingWorkspaceProjectInput; reason: string; score: number }[] = [];

  for (const project of eligible) {
    const candidateLabels = [project.name, project.code, ...project.aliases];
    let bestScore = 0;
    let bestReason = "";

    for (const label of candidateLabels) {
      const labelKey = aliasKey(label);
      if (!labelKey) continue;
      const compactLabel = labelKey.replace(/\s+/g, "");
      const localAcronym = acronymOf(label);

      if (
        (compactLabel.length >= 3 && extAcronym && compactLabel === extAcronym) ||
        (localAcronym.length >= 3 && extKey.replace(/\s+/g, "") === localAcronym)
      ) {
        if (0.9 > bestScore) {
          bestScore = 0.9;
          bestReason = `Acronym match (${label})`;
        }
      }

      const localTokens = tokenizeName(label);
      if (localTokens.length > 0 && extTokens.length > 0) {
        const localSet = new Set(localTokens);
        const extSet = new Set(extTokens);
        const shared = [...localSet].filter((t) => extSet.has(t));
        const unionSize = new Set([...localSet, ...extSet]).size;
        const jaccard = unionSize > 0 ? shared.length / unionSize : 0;
        const allLocalContained = shared.length === localSet.size && localSet.size >= 1 && shared.some((t) => t.length >= 4);
        if ((jaccard >= 0.5 || allLocalContained) && jaccard + 0.2 > bestScore) {
          bestScore = Math.min(0.89, jaccard + 0.2);
          bestReason = `Name token similarity (${shared.join(", ")})`;
        }
      }
    }

    if (bestScore > 0) {
      similar.push({ project, reason: bestReason, score: bestScore });
    }
  }

  if (similar.length === 0) return null;
  similar.sort((a, b) => b.score - a.score || a.project.name.localeCompare(b.project.name));
  const top = similar[0]!;
  return {
    projectId: top.project.id,
    projectName: top.project.name,
    projectCode: top.project.code,
    matchType: "similarity",
    requiresConfirmation: true,
    reason: `${top.reason} — requires Administrator confirmation.`,
    ambiguousCandidates:
      similar.length > 1
        ? similar.slice(0, 4).map((s) => ({
            projectId: s.project.id,
            projectName: s.project.name,
            reason: s.reason,
          }))
        : [],
  };
}

export function buildSafeProjectCode(name: string, existingCodes: Set<string>): string {
  const words = tokenizeName(name);
  const rawBase =
    words.length >= 2
      ? words.slice(0, 4).map((w) => w[0]!.toUpperCase()).join("")
      : name.replace(/[^a-zA-Z0-9]/g, "").slice(0, 4).toUpperCase() || "KLR";
  const base = rawBase.slice(0, 8);
  if (!existingCodes.has(base.toLowerCase())) return base;
  for (let i = 2; i <= 999; i++) {
    const candidate = `${base.slice(0, 6)}${i}`;
    if (!existingCodes.has(candidate.toLowerCase())) return candidate;
  }
  return `K${Date.now().toString().slice(-6)}`;
}

export function buildKlaarinProjectDirectorySummary(params: {
  externalProjects: KlaarinExternalProjectRow[];
  workspaceProjects: MatchingWorkspaceProjectInput[];
  approvedLinks: MatchingApprovedLinkInput[];
  taskCountsByPair: Map<string, number>;
  timeEntryCountsByExtProject: Map<number, number>;
  history: KlaarinProjectSyncRun[];
  lastSyncedAt: string | null;
}): KlaarinProjectDirectorySummary {
  const workspaceById = new Map(params.workspaceProjects.map((p) => [p.id, p]));
  const linkByExtId = new Map(params.approvedLinks.map((l) => [l.external_project_id, l]));
  const linkByLocalId = new Map(params.approvedLinks.map((l) => [l.project_id, l]));
  const extById = new Map(params.externalProjects.map((e) => [e.external_project_id, e]));

  const unlinkedWorkspaceProjects = params.workspaceProjects.filter(
    (p) => !linkByLocalId.has(p.id) && !p.isArchived,
  );

  const items: KlaarinProjectDirectoryItem[] = params.externalProjects.map((ext) => {
    const approved = linkByExtId.get(ext.external_project_id) ?? null;
    const local = approved ? workspaceById.get(approved.project_id) ?? null : null;
    const unavailableOrArchived = isExternalProjectArchivedOrUnavailable(ext);
    const pairKey = approved ? `${approved.project_id}:${approved.external_project_id}` : "";

    const linkedProject =
      approved && local
        ? {
            projectId: local.id,
            projectName: local.name,
            projectCode: local.code,
            primarySource: local.primarySource,
            sourceClassification: deriveProjectSourceClassification(local.primarySource, true),
            inMasterTimeline: local.inMasterTimeline,
            isArchived: local.isArchived,
            approvedAt: approved.approved_at,
            syncedTaskCount: params.taskCountsByPair.get(pairKey) ?? 0,
            timeEntryCount: params.timeEntryCountsByExtProject.get(ext.external_project_id) ?? 0,
          }
        : null;

    let suggestedMatch: ProjectSuggestedMatch | null = null;
    let mappingStatus: ProjectMappingStatus;

    if (linkedProject) {
      mappingStatus = "linked";
    } else if (ext.is_ignored) {
      mappingStatus = "ignored";
    } else if (unavailableOrArchived) {
      mappingStatus = "archived_unavailable";
    } else {
      suggestedMatch = normalizeCandidateMatch(ext.name, unlinkedWorkspaceProjects);
      if (suggestedMatch && suggestedMatch.ambiguousCandidates.length > 1) {
        mappingStatus = "ambiguous";
      } else if (suggestedMatch) {
        mappingStatus = "suggested";
      } else {
        mappingStatus = "unlinked";
      }
    }

    return {
      externalProjectId: ext.external_project_id,
      name: ext.name,
      status: ext.status,
      startDate: ext.start_date,
      deadline: ext.deadline,
      url: ext.url,
      externalCreatedAt: ext.external_created_at,
      externalUpdatedAt: ext.external_updated_at,
      isIgnored: ext.is_ignored,
      ignoredAt: ext.ignored_at,
      isUnavailable: ext.is_unavailable,
      unavailableAt: ext.unavailable_at,
      lastSyncedAt: ext.last_synced_at,
      mappingStatus,
      linkedProject,
      suggestedMatch,
    };
  });

  const workspaceProjects: WorkspaceProjectMappingSummary[] = params.workspaceProjects.map((p) => {
    const link = linkByLocalId.get(p.id) ?? null;
    const ext = link ? extById.get(link.external_project_id) ?? null : null;
    const isExtUnavailable = ext ? isExternalProjectArchivedOrUnavailable(ext) : false;
    const pairKey = link ? `${p.id}:${link.external_project_id}` : "";

    return {
      projectId: p.id,
      projectCode: p.code,
      projectName: p.name,
      aliases: p.aliases,
      primarySource: p.primarySource,
      sourceClassification: deriveProjectSourceClassification(p.primarySource, Boolean(link)),
      inMasterTimeline: p.inMasterTimeline,
      isArchived: p.isArchived,
      mappingStatus: !link ? "unmapped" : isExtUnavailable ? "unavailable" : "mapped",
      externalProjectId: link?.external_project_id ?? null,
      externalProjectName: ext?.name ?? link?.external_project_name ?? null,
      externalProjectStatus: ext?.status ?? null,
      externalProjectUrl: ext?.url ?? null,
      isExternalUnavailable: isExtUnavailable,
      syncedTaskCount: link ? params.taskCountsByPair.get(pairKey) ?? 0 : 0,
      timeEntryCount: link ? params.timeEntryCountsByExtProject.get(link.external_project_id) ?? 0 : 0,
    };
  });

  return {
    total: items.length,
    linked: items.filter((i) => i.mappingStatus === "linked").length,
    unlinked: items.filter((i) => i.mappingStatus === "unlinked").length,
    suggested: items.filter((i) => i.mappingStatus === "suggested" || i.mappingStatus === "ambiguous").length,
    ignored: items.filter((i) => i.mappingStatus === "ignored").length,
    unavailableOrArchived: items.filter((i) => isExternalProjectArchivedOrUnavailable({ status: i.status, is_unavailable: i.isUnavailable })).length,
    lastSyncedAt: params.lastSyncedAt,
    items,
    workspaceProjects,
    history: params.history,
  };
}
