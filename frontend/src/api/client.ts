import type {
  CourseDetail,
  CourseSummary,
  DashboardResponse,
  HealthResponse,
  ImportSummaryResponse,
  JudgeLanguage,
  JudgeRunResponse,
  JudgeSubmitResponse,
  LessonDetail,
  ProblemDetail,
  ProblemsListResponse,
  QuizAttemptSummary,
  QuizCheckSingleResponse,
  QuizMetaResponse,
  QuizMistakeItem,
  QuizQuestionsResponse,
  QuizSubjectInfo,
  QuizSubmitResponse,
  RandomExamResponse,
  SqlDataset,
  SqlDatasetSchema,
  SqlDialect,
  SqlExecuteResponse,
  StatsResponse,
  SubmissionSummary,
} from '../types/api';

export class ApiError extends Error {
  status: number;
  details?: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  if (!res.ok) {
    let msg = `Lỗi máy chủ (${res.status})`;
    let details: unknown;
    try {
      const data = await res.json();
      details = data;
      if (typeof data?.error === 'string') msg = data.error;
      else if (typeof data?.message === 'string') msg = data.message;
    } catch {
      const txt = await res.text().catch(() => '');
      if (txt) msg = txt.slice(0, 240);
    }
    throw new ApiError(msg, res.status, details);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return res.json() as Promise<T>;
}

export function parseDatasetSchema(raw: SqlDatasetSchema | string | null | undefined): SqlDatasetSchema {
  if (!raw) return { tables: [] };
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed?.tables)) return parsed as SqlDatasetSchema;
      if (Array.isArray(parsed)) return { tables: parsed };
    } catch {
      return { tables: [] };
    }
  }
  if (typeof raw === 'object' && Array.isArray((raw as SqlDatasetSchema).tables)) {
    return raw as SqlDatasetSchema;
  }
  return { tables: [] };
}

export function parseOptionsArray(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((x) => String(x));
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map((x) => String(x));
    } catch {
      return [];
    }
  }
  return [];
}

export function parseNumberArray(raw: unknown): number[] {
  if (Array.isArray(raw)) return raw.map((x) => Number(x)).filter((n) => !Number.isNaN(n));
  if (typeof raw === 'number') return [raw];
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map((x) => Number(x)).filter((n) => !Number.isNaN(n));
    } catch {
      return [];
    }
  }
  return [];
}

export const api = {
  getHealth: () => request<HealthResponse>('/api/health'),

  getDashboard: () => request<DashboardResponse>('/api/dashboard'),

  getCourses: () => request<CourseSummary[]>('/api/courses'),

  getCourse: (slug: string) => request<CourseDetail>(`/api/courses/${encodeURIComponent(slug)}`),

  getLesson: (slug: string) => request<LessonDetail>(`/api/lessons/${encodeURIComponent(slug)}`),

  saveLessonProgress: (
    slug: string,
    body: {
      completed: boolean;
      quiz_score?: number;
      quiz_state?: {
        selectedAnswers: Record<number, number[]>;
        checkedQuiz: Record<number, boolean>;
        passedQuiz: Record<number, boolean>;
        wrongAttempted: Record<number, boolean>;
      } | null;
    }
  ) =>
    request<{ completed?: boolean; quiz_score?: number | null }>(`/api/lessons/${encodeURIComponent(slug)}/progress`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  getProblems: (params: {
    subject?: string;
    topic?: string;
    difficulty?: string;
    status?: string;
    search?: string;
    page?: number;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.subject && params.subject !== 'all') qs.set('subject', params.subject);
    if (params.topic && params.topic !== 'all') qs.set('topic', params.topic);
    if (params.difficulty && params.difficulty !== 'all') qs.set('difficulty', params.difficulty);
    if (params.status && params.status !== 'all') qs.set('status', params.status);
    if (params.search?.trim()) qs.set('search', params.search.trim());
    if (params.page) qs.set('page', String(params.page));
    if (params.limit) qs.set('limit', String(params.limit));
    const query = qs.toString();
    return request<ProblemsListResponse>(`/api/problems${query ? `?${query}` : ''}`);
  },

  getProblem: (
    code: string,
    nav?: {
      subject?: string;
      topic?: string;
      difficulty?: string;
      status?: string;
      search?: string;
    }
  ) => {
    const qs = new URLSearchParams();
    if (nav?.subject && nav.subject !== 'all') qs.set('subject', nav.subject);
    if (nav?.topic && nav.topic !== 'all') qs.set('topic', nav.topic);
    if (nav?.difficulty && nav.difficulty !== 'all') qs.set('difficulty', nav.difficulty);
    if (nav?.status && nav.status !== 'all') qs.set('status', nav.status);
    if (nav?.search?.trim()) qs.set('search', nav.search.trim());
    const query = qs.toString();
    return request<ProblemDetail>(
      `/api/problems/${encodeURIComponent(code)}${query ? `?${query}` : ''}`
    );
  },

  runJudge: (payload: {
    problem_code: string;
    language: JudgeLanguage;
    code: string;
    custom_input?: string;
  }) =>
    request<JudgeRunResponse>('/api/judge/run', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  submitJudge: (payload: { problem_code: string; language: JudgeLanguage; code: string }) =>
    request<JudgeSubmitResponse>('/api/judge/submit', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getProblemSubmissions: (code: string) =>
    request<SubmissionSummary[]>(`/api/problems/${encodeURIComponent(code)}/submissions`),

  getSubmission: (id: number) => request<SubmissionSummary>(`/api/submissions/${id}`),

  getSqlDatasets: () => request<SqlDataset[]>('/api/sql/datasets'),

  executeSql: (payload: { dataset_slug: string; dialect: SqlDialect; sql: string }) =>
    request<SqlExecuteResponse>('/api/sql/execute', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getQuizSubjects: () => request<QuizSubjectInfo[]>('/api/quiz/subjects'),

  getQuizMeta: (subject = 'sql') =>
    request<QuizMetaResponse>(`/api/quiz/meta?subject=${encodeURIComponent(subject)}`),

  getQuizQuestions: (params: {
    subject?: string;
    chapter?: string;
    limit?: number;
    offset?: number;
    mistakes_only?: boolean;
    bookmarked_only?: boolean;
  }) => {
    const qs = new URLSearchParams();
    qs.set('subject', params.subject ?? 'sql');
    if (params.chapter && params.chapter !== 'all') qs.set('chapter', params.chapter);
    if (params.limit != null) qs.set('limit', String(params.limit));
    if (params.offset != null) qs.set('offset', String(params.offset));
    if (params.mistakes_only) qs.set('mistakes_only', 'true');
    if (params.bookmarked_only) qs.set('bookmarked_only', 'true');
    return request<QuizQuestionsResponse>(`/api/quiz/questions?${qs.toString()}`);
  },

  checkQuizSingle: (payload: { question_id: number; selected: number[] }) =>
    request<QuizCheckSingleResponse>('/api/quiz/check-single', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createRandomExam: (payload: {
    subject: string;
    chapters?: string[];
    chapter_counts?: Array<{ chapter: string; count: number }>;
    shuffle_questions?: boolean;
    count: number;
    duration_sec: number;
    mistakes_only?: boolean;
  }) =>
    request<RandomExamResponse>('/api/quiz/random-exam', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  submitQuizAttempt: (
    attemptId: number,
    payload: {
      answers: Array<{ question_id: number; selected: number[] }>;
      duration_sec: number;
    }
  ) =>
    request<QuizSubmitResponse>(`/api/quiz/attempts/${attemptId}/submit`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getQuizAttempts: (subject?: string) => {
    const qs = new URLSearchParams();
    if (subject && subject !== 'all') qs.set('subject', subject);
    const query = qs.toString();
    return request<QuizAttemptSummary[]>(`/api/quiz/attempts${query ? `?${query}` : ''}`);
  },

  getQuizMistakes: (subject = 'sql') =>
    request<QuizMistakeItem[]>(`/api/quiz/mistakes?subject=${encodeURIComponent(subject)}`),

  masterQuizMistake: (questionId: number) =>
    request<{ ok?: boolean }>(`/api/quiz/mistakes/${questionId}/master`, {
      method: 'POST',
    }),

  toggleQuizBookmark: (questionId: number, bookmarked?: boolean) =>
    request<{ question_id: number; bookmarked: boolean }>(`/api/quiz/bookmarks/${questionId}`, {
      method: 'POST',
      body: JSON.stringify(bookmarked === undefined ? {} : { bookmarked }),
    }),

  resetQuizProgress: (payload: { subject: string; chapter?: string }) =>
    request<{ ok: boolean; deleted_count: number }>('/api/quiz/progress/reset', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getStats: () => request<StatsResponse>('/api/stats'),

  importBundle: (bundle: unknown) =>
    request<ImportSummaryResponse>('/api/import', {
      method: 'POST',
      body: JSON.stringify(bundle),
    }),

  exportBundle: () => request<unknown>('/api/export'),
};
