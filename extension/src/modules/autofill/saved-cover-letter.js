import {renderStudioPDF} from '../document-delivery/studio-pdf.mjs';

export function allowsAutomaticCoverLetter(job) {
  // Older queue records can have saved text without either preference flag.
  return (job.resume?.coverLetterEnabled ?? job.coverLetterEnabled) !== false;
}

export async function savedCoverLetter(job) {
  if (!allowsAutomaticCoverLetter(job)) return null;
  const text=job.resume?.coverLetterRaw||job.coverLetterRaw||'';
  if(!text.trim())return null;
  if(!job.resume?.snapshot||job.resume.inputRevision!==job.inputRevision)return {text};
  const pdf=await renderStudioPDF({jobId:job.id,job:{input:{candidateId:job.candidateId}},result:{resume:job.resume.snapshot.resume,coverLetter:text}},'cover-letter');
  return {text,resumeBase64:pdf.base64,fileName:pdf.filename||'Cover letter.pdf'};
}
