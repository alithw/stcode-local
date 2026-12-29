export type Subject = 'python' | 'java' | 'sql' | 'dsa';
export type Difficulty = 'warmup' | 'easy' | 'medium' | 'hard';
export type LessonType = 'reading' | 'guided' | 'practice';
export type ProblemStatus = 'ac' | 'attempted' | 'todo';
export type InputMode = 'stdin' | 'file' | 'multi_file' | 'sql';
export type SqlDialect = 'tsql' | 'mysql';
export type JudgeLanguage =
  | 'c'
  | 'cpp'
  | 'python'
  | 'java'
  | 'javascript'
  | 'go'
  | 'rust'
  | 'tsql'
  | 'mysql';
export type Verdict = 'AC' | 'WA' | 'TLE' | 'MLE' | 'RE' | 'CE' | 'PENDING' | 'ERR';

export interface EngineStatus {
  available: boolean;
  message: string;
}

export interface HealthResponse {
  status: string;
  sqlite: boolean;
  mssql: EngineStatus;
  mariadb: EngineStatus;
  python_version: string | null;
  java_version: string | null;
  c_version?: string | null;
  cpp_version?: string | null;
  node_version?: string | null;
  go_version?: string | null;
  rust_version?: string | null;
}

export interface CourseSummary {
  id?: number;
  slug: string;
  subject: Subject;
  title: string;
  description: string;
  module_count: number;
  lesson_count: number;
  completed_lessons: number;
}

export interface LessonBrief {
  id?: number;
  slug: string;
  title: string;
  order_idx?: number;
  estimated_minutes?: number;
  lesson_type?: LessonType;
  problem_count?: number;
  quiz_count?: number;
  completed: boolean;
  quiz_score?: number | null;
}

export interface ModuleWithLessons {
  id?: number;
  slug?: string;
  title: string;
  description?: string;
  order_idx?: number;
  lessons: LessonBrief[];
}

export interface CourseDetail {
  id?: number;
  slug: string;
  subject: Subject;
  title: string;
  description: string;
  modules: ModuleWithLessons[];
}

export interface CheckpointQuiz {
  id?: string | number;
  question_code?: string;
  prompt_md?: string;
  prompt?: string;
  question?: string;
  code_snippet?: string | null;
  options: string[];
  correct_answers?: number[];
  correct?: number[];
  answer?: number;
  multi_select?: boolean;
  is_multi?: boolean;
  explanation?: string;
  explanation_md?: string;
}

export interface LessonLinkedProblem {
  code: string;
  title: string;
  difficulty?: Difficulty;
  status?: ProblemStatus;
  subject?: Subject;
}

export interface LessonQuizState {
  selectedAnswers: Record<number, number[]>;
  checkedQuiz: Record<number, boolean>;
  passedQuiz: Record<number, boolean>;
  wrongAttempted: Record<number, boolean>;
}

export interface LessonDetail {
  lesson: {
    id?: number;
    slug: string;
    title: string;
    content_md: string;
    estimated_minutes?: number;
    lesson_type?: LessonType;
    module_id?: number;
  };
  course_slug: string;
  course_title?: string;
  module_title: string;
  prev_slug: string | null;
  next_slug: string | null;
  progress: {
    completed: boolean;
    quiz_score?: number | null;
    updated_at?: string | null;
    quiz_state?: LessonQuizState | null;
  } | null;
  checkpoint_quizzes: CheckpointQuiz[];
  problems: LessonLinkedProblem[];
}

export interface ProblemListItem {
  code: string;
  subject: Subject;
  title: string;
  topic: string;
  subtopic?: string | null;
  difficulty: Difficulty;
  status: ProblemStatus;
  last_verdict?: Verdict | string | null;
  test_case_count: number;
  sql_type?: string | null;
  input_mode: InputMode;
  input_filename?: string | null;
}

export interface ProblemsListResponse {
  items: ProblemListItem[];
  total: number;
  topics: string[];
}

export interface TestCaseItem {
  id?: number;
  idx: number;
  input_data: string;
  expected_output: string;
  is_sample: boolean;
  is_generated?: boolean;
  order_sensitive?: boolean;
}

export interface SqlSchemaColumn {
  name: string;
  type: string;
  pk?: boolean;
  nullable?: boolean;
  fk?: string | null;
  note?: string | null;
}

export interface SqlSchemaTable {
  name: string;
  description?: string | null;
  columns: SqlSchemaColumn[];
}

export interface SqlDatasetSchema {
  tables: SqlSchemaTable[];
}

export interface SqlDataset {
  id?: number;
  slug: string;
  name: string;
  description: string;
  schema_json: SqlDatasetSchema | string;
}

export interface ProblemHint {
  title?: string;
  content: string;
}

export interface PresetFile {
  path: string;
  content: string;
  encoding?: string;
  compile?: boolean;
  readonly?: boolean;
}

export interface ProblemDetail {
  id?: number;
  code: string;
  subject: Subject;
  title: string;
  topic: string;
  subtopic?: string | null;
  difficulty: Difficulty;
  statement_md: string;
  time_limit_ms: number;
  memory_limit_mb: number;
  input_mode: InputMode;
  input_filename?: string | null;
  sql_type?: string | null;
  sql_dataset_id?: number | null;
  sql_dataset_slug?: string | null;
  supported_dialects?: SqlDialect[];
  supported_dialects_json?: string | null;
  allowed_languages?: JudgeLanguage[];
  starter_code?: string | null;
  fixed_main_code?: string | null;
  fixed_main_mode?: string;
  preset_files?: PresetFile[];
  reference_solution?: string | null;
  reference_lang?: string | null;
  source?: string | null;
  hints?: Array<ProblemHint | string>;
  status: ProblemStatus;
  last_verdict?: Verdict | string | null;
  prev_code?: string | null;
  next_code?: string | null;
  problem_index?: number;
  problem_total?: number;
  latest_submission_code?: string | null;
  latest_submission_lang?: string | null;
  test_case_count: number;
  test_cases: TestCaseItem[];
  sql_dataset?: SqlDataset | null;
}

export interface JudgeTestResult {
  idx: number;
  status: string;
  input?: string;
  expected?: string;
  actual?: string;
  runtime_ms?: number;
  memory_kb?: number | null;
  error?: string | null;
  columns?: string[];
  rows?: unknown[][];
}

export interface JudgeRunResponse {
  verdict: Verdict;
  runtime_ms: number;
  memory_kb?: number | null;
  compile_error?: string | null;
  results: JudgeTestResult[];
}

export interface JudgeSubmitResponse {
  submission_id: number;
  verdict: Verdict;
  passed_count: number;
  total_count: number;
  runtime_ms: number;
  memory_kb?: number | null;
  compile_error?: string | null;
  results: JudgeTestResult[];
}

export interface SubmissionSummary {
  id: number;
  problem_code: string;
  problem_title?: string;
  subject?: Subject;
  language: string;
  verdict: Verdict;
  passed_count: number;
  total_count: number;
  runtime_ms: number;
  memory_kb?: number | null;
  created_at: string;
  code?: string;
  compile_error?: string | null;
  results?: JudgeTestResult[];
  detail_json?: string | null;
}

export interface SqlExecuteResponse {
  ok: boolean;
  columns: string[];
  rows: unknown[][];
  row_count: number;
  runtime_ms: number;
  error?: string | null;
}

export interface QuizChapterMeta {
  name: string;
  count: number;
  answered_count?: number;
  correct_count?: number;
  bookmarked_count?: number;
}

export interface QuizMetaResponse {
  total: number;
  chapters: QuizChapterMeta[];
  mistake_count: number;
  answered_count?: number;
  correct_count?: number;
  bookmarked_count?: number;
}

export interface QuizSubjectInfo {
  subject: string;
  label: string;
  description: string;
  question_count: number;
  chapter_count: number;
  mistake_count: number;
  attempt_count: number;
}

export interface QuizQuestion {
  id: number;
  question_code?: string;
  subject?: string;
  chapter: string;
  difficulty?: Difficulty;
  prompt_md: string;
  code_snippet?: string | null;
  options: string[];
  multi_select?: boolean;
  is_multi?: boolean;
  correct_answers?: number[];
  explanation_md?: string | null;
  wrong_count?: number;
  mastered?: boolean;
  bookmarked?: boolean;
  study_selected?: number[];
  study_is_correct?: boolean;
}

export interface QuizQuestionsResponse {
  items: QuizQuestion[];
  total: number;
}

export interface QuizCheckSingleResponse {
  is_correct: boolean;
  correct_answers: number[];
  explanation_md: string;
}

export interface RandomExamResponse {
  attempt_id: number;
  duration_sec: number;
  questions: QuizQuestion[];
}

export interface QuizReviewItem {
  question_id: number;
  question_code?: string;
  chapter?: string;
  prompt_md: string;
  code_snippet?: string | null;
  options: string[];
  multi_select?: boolean;
  is_multi?: boolean;
  selected: number[];
  correct_answers: number[];
  is_correct: boolean;
  explanation_md?: string | null;
}

export interface QuizSubmitResponse {
  attempt_id: number;
  score: number;
  correct_count: number;
  total_count: number;
  review: QuizReviewItem[];
}

export interface QuizAttemptSummary {
  id: number;
  subject?: string;
  status?: string;
  mode?: string;
  total_count?: number;
  total_questions?: number;
  correct_count: number;
  score: number;
  duration_sec?: number;
  started_at?: string;
  submitted_at?: string | null;
  created_at?: string;
}

export interface QuizMistakeItem {
  id?: number;
  question_id?: number;
  wrong_count?: number;
  last_wrong_at?: string;
  mastered?: boolean;
  bookmarked?: boolean;
  question?: QuizQuestion;
  question_code?: string;
  chapter?: string;
  prompt_md?: string;
  code_snippet?: string | null;
  options?: string[];
  multi_select?: boolean;
  is_multi?: boolean;
  correct_answers?: number[];
  explanation_md?: string | null;
}

export interface DashboardResponse {
  courses: CourseSummary[];
  problem_stats: {
    total: number;
    solved: number;
    by_subject: Record<string, { total: number; solved: number; attempted?: number }> | Array<{ subject: string; total: number; solved: number; attempted?: number }>;
  };
  quiz_stats: {
    total_questions: number;
    attempts_count: number;
    avg_score: number;
    mistake_count: number;
  };
  recent_submissions: SubmissionSummary[];
  continue_lessons: Array<{
    lesson_slug?: string;
    lesson_title?: string;
    slug?: string;
    title?: string;
    course_slug: string;
    course_title?: string;
    subject?: Subject;
    module_title?: string;
    completed?: boolean;
    estimated_minutes?: number;
  }>;
}

export interface StatsResponse {
  courses?: number;
  modules?: number;
  lessons?: number;
  completed_lessons?: number;
  problems_total?: number;
  problems_solved?: number;
  problems?: number;
  problems_by_subject?: Record<string, { total: number; solved: number } | number>;
  test_cases?: number;
  sql_datasets?: number;
  quiz_questions?: number;
  submissions?: number;
  quiz_attempts?: number;
  quiz_mistakes?: number;
  [key: string]: unknown;
}

export interface ImportSummaryResponse {
  ok?: boolean;
  courses_upserted?: number;
  modules_upserted?: number;
  lessons_upserted?: number;
  sql_datasets_upserted?: number;
  problems_upserted?: number;
  test_cases_upserted?: number;
  quiz_questions_upserted?: number;
  courses?: number;
  modules?: number;
  lessons?: number;
  sql_datasets?: number;
  problems?: number;
  test_cases?: number;
  quiz_questions?: number;
  message?: string;
  [key: string]: unknown;
}
