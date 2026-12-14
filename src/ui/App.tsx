import { lazy, Suspense, useEffect } from 'react';
import { findLessonMeta, lessonOfMission } from '../content/catalog';
import { loadAllPacks } from '../game/packs';
import { CapstoneList } from './capstone/CapstoneList';
import { ExamList } from './exam/ExamList';
import { BackupBanner } from './BackupBanner';
import { AUTHOR } from '../config/site';
import { Footer } from './Footer';
import { Header } from './Header';
import { Profile } from './profile/Profile';
import { Route, useRoute } from './router';
import { actions, useRoadmap } from './state';
import { SkillTree } from './tree/SkillTree';

// Everything that needs the terminal and the simulators loads when it is first opened,
// so the skill tree appears quickly.
const LessonView = lazy(() => import('./lesson/LessonView').then((m) => ({ default: m.LessonView })));
const ReviewView = lazy(() => import('./lesson/LessonView').then((m) => ({ default: m.ReviewView })));
// The Sandbox is for everything, so it waits for every simulator pack.
const Sandbox = lazy(() => Promise.all([import('./sandbox/Sandbox'), loadAllPacks()]).then(([m]) => ({ default: m.Sandbox })));
const CapstoneView = lazy(() => import('./capstone/CapstoneView').then((m) => ({ default: m.CapstoneView })));
const ExamView = lazy(() => import('./exam/ExamView').then((m) => ({ default: m.ExamView })));
const ExamSimView = lazy(() => import('./exam/ExamSimView').then((m) => ({ default: m.ExamSimView })));
const StartHere = lazy(() => import('./guide/StartHere').then((m) => ({ default: m.StartHere })));
const Author = lazy(() => import('./about/Author').then((m) => ({ default: m.Author })));
const About = lazy(() => import('./about/About').then((m) => ({ default: m.About })));
const InterviewView = lazy(() => import('./interview/InterviewView').then((m) => ({ default: m.InterviewView })));

/** Views that use the whole window (terminal layouts): no footer. */
const FULL_SCREEN = new Set<Route['view']>(['lesson', 'review', 'sandbox', 'exam-sim', 'interview']);

export function App() {
  const route = useRoute();
  // A link to a lesson the current role doesn't show switches to the lesson's home roadmap.
  const linked = route.view === 'lesson' ? findLessonMeta(route.lessonId) : route.view === 'review' ? lessonOfMission(route.missionId) : undefined;
  const { lessons: roleLessons } = useRoadmap();
  useEffect(() => {
    if (linked?.roadmap && !roleLessons.some((l) => l.id === linked.id)) actions().setRoadmap(linked.roadmap);
  }, [linked, roleLessons]);
  let body;
  if (route.view === 'lesson') {
    body = <LessonView lessonId={route.lessonId} missionIndex={route.mission} />;
  } else if (route.view === 'start') {
    body = <StartHere />;
  } else if (route.view === 'about') {
    body = <About />;
  } else if (route.view === 'author') {
    body = AUTHOR.name ? <Author /> : <About />;
  } else if (route.view === 'profile') {
    body = <Profile />;
  } else if (route.view === 'sandbox') {
    body = <Sandbox preset={route.preset} />;
  } else if (route.view === 'projects') {
    body = route.projectId ? <CapstoneView key={route.projectId} projectId={route.projectId} /> : <CapstoneList />;
  } else if (route.view === 'exams') {
    body = route.examId ? <ExamView key={route.examId} examId={route.examId} /> : <ExamList />;
  } else if (route.view === 'exam-sim') {
    body = <ExamSimView key={route.id} examId={route.id} />;
  } else if (route.view === 'interview') {
    body = <InterviewView />;
  } else if (route.view === 'review') {
    body = <ReviewView missionId={route.missionId} />;
  } else {
    body = <SkillTree />;
  }
  return (
    <div className="app">
      <Header route={route} />
      {route.view !== 'lesson' && route.view !== 'review' && <BackupBanner />}
      <Suspense fallback={<div className="loading-screen">{route.view === 'start' ? 'Loading the guide…' : route.view === 'about' || route.view === 'author' ? 'Loading…' : 'Loading the terminal…'}</div>}>{body}</Suspense>
      {!FULL_SCREEN.has(route.view) && <Footer route={route} />}
    </div>
  );
}
