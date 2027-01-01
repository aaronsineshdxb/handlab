/**
 * Browser-side classroom API. All endpoints are same-origin (/api/class/*),
 * which the CSP's connect-src 'self' already allows. Student identity is a
 * UUID persisted in localStorage — no accounts, no server-side auth.
 *
 * Split into studentClient and teacherClient so routes only bundle the
 * endpoints they call.
 */
export {
  clearJoinState,
  getStudentId,
  joinClass,
  loadJoinState,
  postProgress,
  saveJoinState,
  type JoinState,
} from "./studentClient";
export {
  closeClass,
  fetchClassState,
  hostClass,
  updateClassLesson,
  type ClassStateFetchResult,
  type UpdateLessonResponse,
} from "./teacherClient";
