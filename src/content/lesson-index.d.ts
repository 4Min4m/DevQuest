declare module 'virtual:lesson-index' {
  import type { CapstoneMeta } from '../game/capstone';
  import type { LessonMeta } from '../game/types';
  const index: LessonMeta[];
  export default index;
  export const capstones: CapstoneMeta[];
}
