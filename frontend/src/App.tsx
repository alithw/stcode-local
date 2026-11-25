import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ThemeProvider } from './contexts/ThemeContext';
import { ToastProvider } from './contexts/ToastContext';
import { Layout } from './components/Layout';
import { DashboardPage } from './pages/DashboardPage';
import { CoursesPage } from './pages/CoursesPage';
import { CourseDetailPage } from './pages/CourseDetailPage';
import { LessonPage } from './pages/LessonPage';
import { PracticeListPage } from './pages/PracticeListPage';
import { ProblemWorkspacePage } from './pages/ProblemWorkspacePage';
import { SqlLabPage } from './pages/SqlLabPage';
import { QuizPage } from './pages/QuizPage';
import { DataManagerPage } from './pages/DataManagerPage';

export function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <BrowserRouter>
          <Layout>
            <Routes>
              <Route path="/" element={<DashboardPage />} />
              <Route path="/courses" element={<CoursesPage />} />
              <Route path="/courses/:slug" element={<CourseDetailPage />} />
              <Route path="/lessons/:slug" element={<LessonPage />} />
              <Route path="/practice" element={<PracticeListPage />} />
              <Route path="/practice/:code" element={<ProblemWorkspacePage />} />
              <Route path="/sql-lab" element={<SqlLabPage />} />
              <Route path="/quiz" element={<QuizPage />} />
              <Route path="/data" element={<DataManagerPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Layout>
        </BrowserRouter>
      </ToastProvider>
    </ThemeProvider>
  );
}

export default App;
