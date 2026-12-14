import { EXAM_NOTICE, examTrademark } from '../../config/site';

/** The start notice of every practice exam and exam simulator: the brief's exact words, then the trademark line. */
export function ExamNotice({ modelledOn }: { modelledOn: string }) {
  const mark = examTrademark(modelledOn);
  return (
    <div className="exam-notice" role="note" aria-label="Practice notice">
      <p className="exam-notice-main">{EXAM_NOTICE}</p>
      <p className="exam-notice-mark">
        Modelled on {modelledOn}.{mark && ` ${mark}`}
      </p>
    </div>
  );
}
