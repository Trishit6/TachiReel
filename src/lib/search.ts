/**
 * Shared search suggestions for the global navbar and Discover.
 *
 * People and safe posts come from `api.search`; hashtags and places are
 * derived from the matched post captions, mirroring the previous behaviour.
 */
import { DEMO_PEOPLE, DEMO_POSTS, isDemoMode, type DemoPerson } from './demo-data';
import { signPaths } from './posts';
import { api, backend } from './backend';

export type SearchGroup = 'People' | 'Posts' | 'Hashtags' | 'Places';

export type SearchSuggestion = {
  id: string;
  group: SearchGroup;
  label: string;
  detail?: string;
  image?: string;
  username?: string;
  postId?: string;
  query?: string;
};

const PLACE_WORDS = [
  'Ubud', 'Bali', 'coast', 'trail', 'market', 'garden', 'coffee', 'bookshop',
  'studio', 'kitchen', 'city', 'mountains', 'seaside', 'home', 'weekend',
];

function hashtags(text: string): string[] {
  return [...new Set(text.match(/#[^\s#]+/g) ?? [])].map((tag) => tag.replace(/[.,!?;:]+$/, ''));
}

function places(text: string): string[] {
  const lower = text.toLowerCase();
  return PLACE_WORDS.filter((place) => lower.includes(place.toLowerCase()));
}

function matches(query: string, value: string | null | undefined): boolean {
  return Boolean(value && value.toLowerCase().includes(query));
}

function demoSuggestions(query: string): SearchSuggestion[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const results: SearchSuggestion[] = [];

  for (const person of DEMO_PEOPLE) {
    if (matches(q, person.display_name) || matches(q, person.username) || matches(q, person.bio)) {
      results.push({
        id: `person-${person.id}`,
        group: 'People',
        label: person.display_name,
        detail: `@${person.username}`,
        image: person.avatar_url ?? undefined,
        username: person.username,
      });
    }
  }

  for (const post of DEMO_POSTS) {
    if (matches(q, post.caption) || matches(q, post.topic)) {
      results.push({
        id: `post-${post.id}`,
        group: 'Posts',
        label: post.caption.length > 66 ? `${post.caption.slice(0, 63)}…` : post.caption,
        detail: post.topic ? `${post.topic} · @${post.author.username}` : `@${post.author.username}`,
        image: post.media_type === 'video' ? post.poster_url : post.media_url,
        postId: post.id,
      });
    }
  }

  return results;
}

type SearchPerson = {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
};

type SearchPost = {
  id: string;
  caption: string;
  topic: string | null;
  media_storage_id: string;
  thumbnail_storage_id: string | null;
  author_username: string | null;
};

async function liveSuggestions(query: string): Promise<SearchSuggestion[]> {
  const client = backend;
  if (!client) return [];
  const q = query.trim().slice(0, 60);
  if (!q) return [];

  const [people, posts] = await Promise.all([
    client.query(api.search.people, { query: q, limit: 4 }) as Promise<SearchPerson[]>,
    client.query(api.search.posts, { query: q, limit: 5 }) as Promise<SearchPost[]>,
  ]);

  const results: SearchSuggestion[] = [];
  for (const row of people ?? []) {
    results.push({
      id: `person-${row.id}`,
      group: 'People',
      label: row.display_name,
      detail: `@${row.username}`,
      image: row.avatar_url ?? undefined,
      username: row.username,
    });
  }

  const media = await signPaths(
    client,
    (posts ?? []).flatMap((row) => [row.media_storage_id, row.thumbnail_storage_id]),
  );
  for (const row of posts ?? []) {
    results.push({
      id: `post-${row.id}`,
      group: 'Posts',
      label: row.caption.length > 66 ? `${row.caption.slice(0, 63)}…` : row.caption || row.topic || 'A moment',
      detail: row.topic
        ? `${row.topic} · @${row.author_username ?? 'member'}`
        : `@${row.author_username ?? 'member'}`,
      image: row.thumbnail_storage_id
        ? media[row.thumbnail_storage_id]
        : media[row.media_storage_id],
      postId: row.id,
    });
  }

  const tags = new Map<string, string>();
  const foundPlaces = new Set<string>();
  for (const row of posts ?? []) {
    for (const tag of [...hashtags(row.caption), ...(row.topic ? [`#${row.topic}`] : [])]) {
      if (matches(q.toLowerCase(), tag)) tags.set(tag.toLowerCase(), tag);
    }
    for (const place of places(row.caption)) {
      if (matches(q.toLowerCase(), place)) foundPlaces.add(place);
    }
  }
  for (const tag of tags.values()) {
    results.push({ id: `tag-${tag}`, group: 'Hashtags', label: tag, detail: 'Explore posts', query: tag });
  }
  for (const place of foundPlaces) {
    results.push({ id: `place-${place}`, group: 'Places', label: place, detail: 'Search captions', query: place });
  }

  return results;
}

export async function getSearchSuggestions(query: string): Promise<SearchSuggestion[]> {
  const clean = query.trim();
  if (!clean) return [];
  // 1-char trigger for # and @; 2 chars for everything else.
  const minLen = /^[#@]/.test(clean) ? 1 : 2;
  if (clean.length < minLen) return [];
  return isDemoMode ? demoSuggestions(clean) : liveSuggestions(clean);
}

export function personLabel(person: DemoPerson): string {
  return `@${person.username}`;
}
