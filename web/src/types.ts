export type Role = 'user' | 'admin';
export type UserStatus = 'active' | 'muted' | 'banned';

export interface PublicUser {
  id: number;
  nickname: string;
  avatarSeed: string;
  avatarId?: string | null;
  role: Role;
}

export interface SelfUser extends PublicUser {
  status: UserStatus;
  email: string | null;
  emailVerified: boolean;
  createdAt: string;
  studentId: string;
  realName: string;
}

export interface PostStats {
  likes: number;
  downvotes?: number;
  bookmarks: number;
  comments: number;
}

export interface Post {
  id: number;
  title: string;
  excerpt: string;
  body?: string;
  imageIds?: string[];
  visibility: 'public' | 'private';
  isDeleted?: boolean;
  createdAt: string;
  updatedAt?: string;
  author: PublicUser | null;
  tags: string[];
  stats: PostStats;
  viewer?: {
    voted: -1 | 0 | 1;
    bookmarked: boolean;
    isAuthor: boolean;
  };
  moderationNote?: string | null;
  screeningStatus?: string;
  pendingReports?: number;
}

export interface Comment {
  id: number;
  postId: number;
  parentId: number | null;
  body: string | null;
  createdAt: string;
  isDeleted: boolean;
  isHidden: boolean;
  visibility?: 'public' | 'private';
  author: PublicUser | null;
}

export interface FeedResponse {
  items: Post[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
  sort?: string;
}

export interface RankingItem {
  rank: number;
  score: number;
  post: {
    id: number;
    title: string;
    excerpt: string;
    createdAt: string;
    author: PublicUser | null;
    stats: { likes: number; comments: number; bookmarks: number };
  };
}

export interface TagCount {
  name: string;
  count: number;
}

export interface Profile {
  user: {
    id: number;
    nickname: string;
    avatarSeed: string;
    role: Role;
    createdAt: string;
    isSelf: boolean;
    stats: { posts: number; likes: number; comments: number };
  };
}

export interface Meta {
  appName: string;
  schoolName: string;
  disclaimer: { short: string; full: string[] };
  moderation: { enabled: boolean; provider: string; model: string };
  features: { emailWebhook: boolean; devEmailCodes: boolean; emailEnabled: boolean; demoAccounts: boolean };
  uploads: { maxBytes: number; reportMaxImages: number };
}

export interface ReportReason {
  value: string;
  label: string;
  hint: string;
}

export interface AdminCounts {
  users: number;
  bannedUsers: number;
  students: number;
  posts: number;
  comments: number;
  pendingReports: number;
  pendingAppeals: number;
  todayPosts: number;
  todayComments: number;
}

export interface AdminReport {
  id: number;
  targetType: 'post' | 'comment';
  targetId: number;
  reasonType: string;
  detail: string;
  targetTitle: string;
  targetExcerpt: string;
  targetAuthorName: string;
  status: 'pending' | 'resolved' | 'dismissed';
  reporterNickname: string;
  handledBy: string | null;
  handledAt: string | null;
  resolutionNote: string | null;
  createdAt: string;
  images: { id: string; url: string }[];
  targetState:
    | { exists: false }
    | {
        exists: true;
        title: string;
        excerpt?: string;
        visibility: 'public' | 'private';
        isDeleted: boolean;
      };
}

export interface AdminContent {
  id: number;
  type: 'post' | 'comment';
  title?: string;
  postTitle?: string;
  postId?: number;
  parentId?: number | null;
  body: string;
  excerpt?: string;
  visibility: 'public' | 'private';
  moderationNote?: string | null;
  screeningStatus?: string | null;
  isDeleted: boolean;
  deletedAt?: string | null;
  createdAt: string;
  updatedAt?: string;
  author: PublicUser | null;
  stats?: {
    likes?: number;
    downvotes?: number;
    comments?: number;
    pendingReports?: number;
  };
}

export interface StudentRow {
  studentId: string;
  name: string;
  createdAt: string;
  userId: number | null;
  nickname: string | null;
}

export interface AdminUser {
  id: number;
  nickname: string;
  realName: string;
  studentId: string;
  email: string | null;
  emailVerified: boolean;
  role: Role;
  status: UserStatus;
  avatarSeed: string;
  createdAt: string;
  lastLoginAt: string | null;
  postCount: number;
  commentCount: number;
  isSelf: boolean;
}

export interface Appeal {
  id: number;
  studentId: string;
  realName: string;
  note: string | null;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  reviewedAt: string | null;
  reviewNote: string | null;
  cardUrl: string;
  currentAccount: { id: number; nickname: string } | null;
}

export interface AuditLog {
  id: number;
  actorUserId: number | null;
  actorNickname: string;
  actorRealName: string;
  actorStudentId: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  detail: unknown;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
}

export interface Paged<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}
