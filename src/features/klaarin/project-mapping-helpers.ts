import type {
  KlaarinProjectDirectoryItem,
  WorkspaceProjectMappingSummary,
} from "./project-directory-model";

export type MappingOperationKind =
  | "unselected"
  | "identical"
  | "new"
  | "replace_target"
  | "remap_external";

export interface MappingClassification {
  kind: MappingOperationKind;
  isNoOp: boolean;
  requiresConfirmationWarning: boolean;
  replacedExternalProjectName: string | null;
  replacedExternalProjectId: number | null;
  replacedTaskCount: number;
  currentLocalProjectName: string | null;
  currentLocalTaskCount: number;
}

/**
 * Classifies a link/manage mapping operation strictly by stable internal and external IDs,
 * preventing false Remap Impact warnings and redundant mutations when the exact mapping already exists.
 */
export function classifyMappingOperation(
  item: KlaarinProjectDirectoryItem,
  targetLocal: WorkspaceProjectMappingSummary | null,
): MappingClassification {
  const currentLinked = item.linkedProject;

  if (!targetLocal) {
    return {
      kind: "unselected",
      isNoOp: true,
      requiresConfirmationWarning: false,
      replacedExternalProjectName: null,
      replacedExternalProjectId: null,
      replacedTaskCount: 0,
      currentLocalProjectName: currentLinked?.projectName ?? null,
      currentLocalTaskCount: currentLinked?.syncedTaskCount ?? 0,
    };
  }

  // Exact same relationship is already approved (check both directions by stable IDs).
  if (
    targetLocal.externalProjectId === item.externalProjectId ||
    currentLinked?.projectId === targetLocal.projectId
  ) {
    return {
      kind: "identical",
      isNoOp: true,
      requiresConfirmationWarning: false,
      replacedExternalProjectName: null,
      replacedExternalProjectId: null,
      replacedTaskCount: 0,
      currentLocalProjectName: currentLinked?.projectName ?? targetLocal.projectName,
      currentLocalTaskCount: currentLinked?.syncedTaskCount ?? targetLocal.syncedTaskCount,
    };
  }

  // Selected FynFlow project already links to a DIFFERENT external Klaarin project.
  if (
    targetLocal.externalProjectId !== null &&
    targetLocal.externalProjectId !== item.externalProjectId
  ) {
    return {
      kind: "replace_target",
      isNoOp: false,
      requiresConfirmationWarning: true,
      replacedExternalProjectName: targetLocal.externalProjectName,
      replacedExternalProjectId: targetLocal.externalProjectId,
      replacedTaskCount: targetLocal.syncedTaskCount,
      currentLocalProjectName: currentLinked?.projectName ?? null,
      currentLocalTaskCount: currentLinked?.syncedTaskCount ?? 0,
    };
  }

  // External project was previously linked to another FynFlow project.
  if (currentLinked && currentLinked.projectId !== targetLocal.projectId) {
    return {
      kind: "remap_external",
      isNoOp: false,
      requiresConfirmationWarning: true,
      replacedExternalProjectName: null,
      replacedExternalProjectId: null,
      replacedTaskCount: 0,
      currentLocalProjectName: currentLinked.projectName,
      currentLocalTaskCount: currentLinked.syncedTaskCount,
    };
  }

  return {
    kind: "new",
    isNoOp: false,
    requiresConfirmationWarning: false,
    replacedExternalProjectName: null,
    replacedExternalProjectId: null,
    replacedTaskCount: 0,
    currentLocalProjectName: null,
    currentLocalTaskCount: 0,
  };
}

/**
 * Formats a concise label for FynFlow project options without duplicating identical codes
 * such as "SWI (SWI)".
 */
export function formatConciseProjectLabel(
  projectName: string,
  projectCode: string,
): { title: string; codeBadge: string | null } {
  const cleanName = projectName.trim();
  const cleanCode = projectCode.trim();
  const same = cleanCode.length === 0 || cleanName.toLowerCase() === cleanCode.toLowerCase();
  return {
    title: cleanName || cleanCode,
    codeBadge: same ? null : cleanCode,
  };
}
