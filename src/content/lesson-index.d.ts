declare module 'virtual:lesson-index' {
  import type { CapstoneMeta } from '../game/capstone';
  import type { LessonMeta } from '../game/types';
  import type { ExamSimMeta } from '../game/examSim';
  const index: LessonMeta[];
  export default index;
  export const capstones: CapstoneMeta[];
  export const examSims: ExamSimMeta[];
}
