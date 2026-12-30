export const statuses = ['open', 'review', 'planned', 'progress', 'complete', 'closed'] as const;
export const audiences = ['public', 'staff', 'custom'] as const;
export const roles = ['admin', 'manager', 'contributor', 'customer'] as const;
export const priorities = ['low', 'normal', 'high'] as const;
export const releaseKinds = ['new', 'improved', 'fixed'] as const;
export const statusNames: Record<Status, string> = {
  open: 'Open', review: 'Under review', planned: 'Planned', progress: 'In progress', complete: 'Complete', closed: 'Closed',
};
export const pageSize = 12;
export const roadmapStatuses = ['review', 'planned', 'progress', 'complete'] as const;

export const feedbackViews = ['new', 'reply', 'active'] as const;

export type FeedbackView = typeof feedbackViews[number];
export type Status = typeof statuses[number];
export type Audience = typeof audiences[number];
export type Role = typeof roles[number];
export type StatusEmailOutcome = 'ineligible' | 'queued';
export const raisesRole = (current:Role, next:Role) => roles.indexOf(next)<roles.indexOf(current);
export type Priority = typeof priorities[number];
export type ReleaseKind = typeof releaseKinds[number];
export type Viewer = { id: string; name: string; role: Role; email?: string };
/** What someone on the public page wants to do. It is kept while they confirm who they are. */
export type VisitorAction =
  | { kind: 'vote' | 'follow'; post: string }
  | { kind: 'post'; board: string; title: string; body: string; category: string | null; key: string }
  | { kind: 'comment'; post: string; body: string; parent: string | null; key: string };
export type Category = { id: string; name: string; posts?: number };
export type Board = {
  id: string; slug: string; name: string; description: string; audience: Audience;
  version: number; categories: Category[]; total: number; archived: boolean;
};
export type Post = {
  id: string; board_id: string; board: string; board_slug: string; title: string; body: string;
  category_id: string | null; category: string | null; status: Status; created_at: string; status_at: string;
  author: string; author_id: string; votes: number; comments: number; voted: boolean; following: boolean;
  version: number; archived?: boolean; board_archived?: boolean; owner_id?: string | null; owner?: string | null;
  priority?: Priority; tags?: string[];
};
export type PostPage = { posts: Post[]; total: number; page: number; pageSize: number };
export type RoadmapCard = Pick<Post, 'id' | 'title' | 'board' | 'status' | 'votes' | 'voted'>;
export type RoadmapPage = {
  posts: RoadmapCard[]; total: number; page: number; pageSize: number;
  statusTotals: Partial<Record<Status, number>>;
};
export type Comment = {
  id: string; post_id: string; author_id: string; author: string; body: string; parent_id: string | null;
  internal?: boolean; created_at: string; edited_at: string | null; version: number;
  /** Kept without its text while people have replied to it. */
  removed?: boolean;
};
export type Attachment = { id: string; name: string; mime: string; author_id: string; size: number };
export type Release = {
  id: string; title: string; body: string; kind: ReleaseKind; labels: string[]; published_at: string | null;
  version: number; links: { id: string; title: string }[];
};
export type Member = Viewer & { email: string; active: boolean; version: number; pendingSignIn?: boolean; legacyCustomer?: boolean; scopedCustomer?: boolean; replacement?: {id:string;email:string}|null };
export type Notice = { id: string; post_id: string; title: string; event: 'status' | 'comment' | 'assignment' | 'post'; created_at: string; read_at: string | null };
export type Activity = { id: string; actor: string; actor_id: string; action: string; at: string; subject_id: string };
export const staff = (role?: Role) => role === 'admin' || role === 'manager' || role === 'contributor';
export const manager = (role?: Role) => role === 'admin' || role === 'manager';
