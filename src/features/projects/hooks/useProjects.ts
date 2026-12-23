import { useMutation, useQuery, useQueryClient } from "../../../lib/scopedQuery";
import { queryKeys } from "../../../lib/queryKeys";
import { useOrganizationId } from "../../../hooks/useOrganizationId";
import {
  getProjects,
  getProjectsPage,
  getProject,
  createProject,
  updateProject,
  deleteProject,
  duplicateProject,
  DuplicateProjectOptions,
  ProjectPayload,
} from "../api/projects.api";

/** Full, unpaginated project list — used by dropdowns/lookups elsewhere that need every project. */
export function useProjects() {
  const wsId = useOrganizationId();
  return useQuery({
    queryKey: queryKeys.projects(wsId),
    queryFn: getProjects,
    enabled: Number.isFinite(wsId),
  });
}

/** Server-paginated project list for the Projects list page. */
export function useProjectsPage(page: number, pageSize: number, search: string, status: string) {
  const wsId = useOrganizationId();
  return useQuery({
    queryKey: queryKeys.projectsPage(wsId, page, pageSize, search, status),
    queryFn: () => getProjectsPage(page, pageSize, search, status),
    enabled: Number.isFinite(wsId),
    placeholderData: (previousData) => previousData,
  });
}

export function useProject(id: string | number | undefined) {
  const wsId = useOrganizationId();
  return useQuery({
    queryKey: queryKeys.project(wsId, id ?? ""),
    queryFn: () => getProject(id!),
    enabled: Number.isFinite(wsId) && !!id,
  });
}

export function useCreateProject() {
  const wsId = useOrganizationId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: ProjectPayload) => createProject(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.projects(wsId) });
    },
  });
}

export function useUpdateProject() {
  const wsId = useOrganizationId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, payload }: { id: number; payload: ProjectPayload }) =>
      updateProject(id, payload),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.projects(wsId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.project(wsId, variables.id) });
    },
  });
}

export function useDeleteProject() {
  const wsId = useOrganizationId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => deleteProject(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.projects(wsId) });
    },
  });
}

export function useDuplicateProject() {
  const wsId = useOrganizationId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, options }: { id: number; options: DuplicateProjectOptions }) => duplicateProject(id, options),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.projects(wsId) });
    },
  });
}
