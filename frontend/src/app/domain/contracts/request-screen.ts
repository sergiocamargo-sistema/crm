import type { CitizenRequest } from '../../features/citizens/models/citizen-detail';
import type {
  RequestCitizenBrief,
  RequestWorkspace,
  RequestAttachment,
  RequestTask,
  RequestComment,
} from '../../features/requests/models/request-detail';
import type { TimelineEntry } from '../../features/activities/models/timeline-entry';

export type RequestDetailSection =
  'tasks' | 'attachments' | 'comments' | 'interactions' | 'timeline' | 'awareness';
export interface RequestOverview {
  readonly citizen: RequestCitizenBrief | null;
  readonly request: Omit<CitizenRequest, 'history'>;
  readonly departmentId: string;
  readonly patternId: string | null;
  readonly taskIds: readonly string[];
  readonly counts: {
    readonly comments: number;
    readonly attachments: number;
    readonly tasks: number;
    readonly completedTasks: number;
    readonly interactions: number;
  };
}
export interface RequestSectionData {
  readonly section: RequestDetailSection;
  readonly tasks?: readonly RequestTask[];
  readonly attachments?: readonly RequestAttachment[];
  readonly comments?: readonly RequestComment[];
  readonly timeline?: readonly TimelineEntry[];
  readonly awareness?: RequestWorkspace['awareness'];
  readonly automations?: RequestWorkspace['automations'];
}
