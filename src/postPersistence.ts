export type Post = {
  id: string;
  title: string;
  excerpt: string;
  body?: string;
  category: string;
  author: string;
  time: string;
  createdAt?: number;
  likes: number;
  comments: number;
  views?: number;
  image?: string;
  imagePath?: string;
  featured?: boolean;
  breaking?: boolean;
  published?: boolean;
  status?: string;
  scheduledAt?: string | number;
  gistStyle?: string;
};

const DELETED_POSTS_KEY = 'fstv-deleted-post-ids';
const CUSTOM_POSTS_KEY = 'fstv-custom-posts';

export function clearLocalPostCache() {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(DELETED_POSTS_KEY);
    localStorage.removeItem(CUSTOM_POSTS_KEY);
  } catch {}
}

export function getDeletedPostIds(): Set<string> {
  return new Set();
}

export function recordDeletedPost(_id: string) {
  clearLocalPostCache();
}

export function getCustomPosts(): Post[] {
  return [];
}

export function saveCustomPost(_post: Partial<Post> & { id: string; title: string; category: string; author: string }) {
  clearLocalPostCache();
}

export function mergeAndFilterPosts(apiPosts: any[]): Post[] {
  const map = new Map<string, Post>();
  for (const p of apiPosts || []) {
    if (p && p.id) {
      map.set(p.id, {
        ...p,
        time: p.time || 'Just now',
        likes: Number(p.likes) || 0,
        comments: Number(p.comments) || 0,
      });
    }
  }

  return Array.from(map.values()).sort(
    (a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0)
  );
}
