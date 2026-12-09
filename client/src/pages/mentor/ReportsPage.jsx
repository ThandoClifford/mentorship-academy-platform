import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { jsPDF } from 'jspdf';
import { useAuth } from '../../context/AuthContext.jsx';
import * as feedbackService from '../../services/feedbackService.js';
import * as goalService from '../../services/goalService.js';
import * as messageService from '../../services/messageService.js';
import * as mentorshipService from '../../services/mentorshipService.js';
import './MentorDashboardPage.css';

const EMPTY_RAW_STATE = {
  loading: true,
  error: '',
  relationships: [],
  pendingRequests: [],
  pendingRequestsError: '',
  details: {},
  loadedAt: null,
};

function getId(value) {
  return typeof value === 'string' ? value : value?.id || value?._id || '';
}

function getPersonName(person, fallback) {
  return `${person?.firstName || ''} ${person?.lastName || ''}`.trim() || fallback;
}

function formatLabel(value) {
  return String(value || '')
    .toLowerCase()
    .replaceAll('_', ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function parseDateValue(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDate(value) {
  const date = parseDateValue(value);
  return date ? date.toLocaleDateString() : '—';
}

function formatLongDate(value) {
  const date = parseDateValue(value);
  return date
    ? date.toLocaleDateString(undefined, { day: '2-digit', month: 'long', year: 'numeric' })
    : '—';
}

function formatDateTime(value) {
  const date = parseDateValue(value);
  return date
    ? date.toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
    : '';
}

function toInputDateValue(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function startOfLocalDay(dateInput) {
  const date = new Date(`${dateInput}T00:00:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function endOfLocalDay(dateInput) {
  const date = new Date(`${dateInput}T23:59:59.999`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function isWithinPeriod(value, period) {
  if (!period?.start || !period?.end) return false;
  const date = parseDateValue(value);
  if (!date) return false;
  return date >= period.start && date <= period.end;
}

function roundAverage(total, count) {
  if (!count) return null;
  return Math.round((total / count) * 10) / 10;
}

function formatPeriodLabel(period) {
  if (!period?.startInput || !period?.endInput) return 'Not generated';
  return `${formatLongDate(startOfLocalDay(period.startInput))} - ${formatLongDate(startOfLocalDay(period.endInput))}`;
}

function validateRange(startInput, endInput) {
  if (!startInput) return 'Start date is required.';
  if (!endInput) return 'End date is required.';
  const start = startOfLocalDay(startInput);
  const end = endOfLocalDay(endInput);
  if (!start || !end) return 'Please provide valid start and end dates.';
  if (end < start) return 'End date cannot be before start date.';
  const todayEnd = endOfLocalDay(toInputDateValue(new Date()));
  if (todayEnd && end > todayEnd) return 'End date cannot be in the future.';
  return '';
}

function StatCard({ label, value, note, tone = 'default' }) {
  return (
    <article className={`mentor-dashboard-stat mentor-dashboard-stat--${tone}`}>
      <span>{label}</span>
      <strong>{value}</strong>
      {note ? <small style={{ color: '#766773', fontSize: '10px', lineHeight: 1.4 }}>{note}</small> : null}
    </article>
  );
}

function Section({ eyebrow, title, children, action }) {
  return (
    <section className="mentor-dashboard-card" style={{ marginBottom: '16px' }}>
      <header className="mentor-dashboard-section-heading">
        <div>
          {eyebrow && <span className="eyebrow">{eyebrow}</span>}
          <h2>{title}</h2>
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

function getLatestPeriodActivity(relationshipItem, period) {
  const detail = relationshipItem.detail || {};
  const candidates = [];
  (detail.messages || []).forEach((message) => {
    if (isWithinPeriod(message.createdAt, period)) {
      candidates.push({ at: message.createdAt, text: `Message activity in ${relationshipItem.menteeName}'s relationship` });
    }
  });
  (detail.feedback || []).forEach((item) => {
    if (isWithinPeriod(item.createdAt, period)) {
      candidates.push({ at: item.createdAt, text: `Feedback activity for ${relationshipItem.menteeName}` });
    }
  });
  (detail.goals || []).forEach((goal) => {
    if (isWithinPeriod(goal.createdAt, period)) candidates.push({ at: goal.createdAt, text: `Goal created: ${goal.title}` });
    if (isWithinPeriod(goal.updatedAt, period)) candidates.push({ at: goal.updatedAt, text: `Goal updated: ${goal.title}` });
    if (goal.completedAt && isWithinPeriod(goal.completedAt, period)) candidates.push({ at: goal.completedAt, text: `Goal completed: ${goal.title}` });
  });
  const relationship = relationshipItem.relationship || {};
  [
    ['requestedAt', `Mentorship requested: ${relationshipItem.menteeName}`],
    ['respondedAt', `Mentorship responded: ${relationshipItem.menteeName}`],
    ['startedAt', `Mentorship started: ${relationshipItem.menteeName}`],
    ['completedAt', `Mentorship completed: ${relationshipItem.menteeName}`],
    ['archivedAt', `Mentorship archived: ${relationshipItem.menteeName}`],
  ].forEach(([field, text]) => {
    if (isWithinPeriod(relationship[field], period)) candidates.push({ at: relationship[field], text });
  });
  candidates.sort((a, b) => parseDateValue(b.at) - parseDateValue(a.at));
  return candidates[0] || null;
}

function buildPeriodReport(raw, mentorId, period) {
  if (!period) return null;
  const relationships = raw.relationships || [];
  const details = raw.details || {};
  let goalsCreatedInPeriod = 0;
  let goalsUpdatedInPeriod = 0;
  let goalsCompletedInPeriod = 0;
  let goalsCompletedTimestampUnavailable = 0;
  let messagesInPeriod = 0;
  let feedbackReceivedInPeriod = 0;
  let feedbackSubmittedInPeriod = 0;
  let feedbackReceivedRatingSum = 0;
  let relationshipsStartedInPeriod = 0;
  let relationshipsCompletedInPeriod = 0;
  let relationshipsRespondedInPeriod = 0;
  let relationshipsArchivedInPeriod = 0;
  let relationshipsRequestedInPeriod = 0;
  let relationshipsWithGoalData = 0;
  let relationshipsWithMessageData = 0;
  let relationshipsWithFeedbackData = 0;
  const menteesWithActivity = new Set();
  const recentActivity = [];

  const perMentee = relationships.map((relationship) => {
    const relationshipId = String(getId(relationship));
    const detail = details[relationshipId] || { goals: [], messages: [], feedback: [] };
    const goals = detail.goals || [];
    const messages = detail.messages || [];
    const feedback = detail.feedback || [];
    const menteeName = getPersonName(relationship.mentee, 'Mentee');
    if (!detail.goalsError) relationshipsWithGoalData += 1;
    if (!detail.messagesError) relationshipsWithMessageData += 1;
    if (!detail.feedbackError) relationshipsWithFeedbackData += 1;

    const relationshipEvents = {
      requested: isWithinPeriod(relationship.requestedAt, period),
      responded: isWithinPeriod(relationship.respondedAt, period),
      started: isWithinPeriod(relationship.startedAt, period),
      completed: isWithinPeriod(relationship.completedAt, period),
      archived: isWithinPeriod(relationship.archivedAt, period),
    };
    if (relationshipEvents.requested) relationshipsRequestedInPeriod += 1;
    if (relationshipEvents.responded) relationshipsRespondedInPeriod += 1;
    if (relationshipEvents.started) relationshipsStartedInPeriod += 1;
    if (relationshipEvents.completed) relationshipsCompletedInPeriod += 1;
    if (relationshipEvents.archived) relationshipsArchivedInPeriod += 1;

    const periodGoalsCreated = goals.filter((goal) => isWithinPeriod(goal.createdAt, period));
    const periodGoalsUpdated = goals.filter((goal) => isWithinPeriod(goal.updatedAt, period));
    const periodGoalsCompleted = goals.filter((goal) => goal.completedAt && isWithinPeriod(goal.completedAt, period));
    const completedWithoutReliableTimestamp = goals.filter((goal) => goal.status === 'COMPLETED' && !goal.completedAt);
    goalsCreatedInPeriod += periodGoalsCreated.length;
    goalsUpdatedInPeriod += periodGoalsUpdated.length;
    goalsCompletedInPeriod += periodGoalsCompleted.length;
    goalsCompletedTimestampUnavailable += completedWithoutReliableTimestamp.length;

    const periodMessages = messages.filter((message) => isWithinPeriod(message.createdAt, period));
    messagesInPeriod += periodMessages.length;

    const periodReceived = feedback.filter((item) => String(getId(item.submittedFor)) === mentorId && isWithinPeriod(item.createdAt, period));
    const periodSubmitted = feedback.filter((item) => String(getId(item.submittedBy)) === mentorId && isWithinPeriod(item.createdAt, period));
    feedbackReceivedInPeriod += periodReceived.length;
    feedbackSubmittedInPeriod += periodSubmitted.length;
    periodReceived.forEach((item) => {
      if (Number.isFinite(Number(item.rating))) feedbackReceivedRatingSum += Number(item.rating);
    });

    const item = {
      relationship,
      relationshipId,
      menteeName,
      detail,
      periodGoalsCreatedCount: periodGoalsCreated.length,
      periodGoalsUpdatedCount: periodGoalsUpdated.length,
      periodGoalsCompletedCount: periodGoalsCompleted.length,
      periodMessagesCount: periodMessages.length,
      periodFeedbackReceivedCount: periodReceived.length,
      periodFeedbackSubmittedCount: periodSubmitted.length,
      completedWithoutReliableTimestampCount: completedWithoutReliableTimestamp.length,
      relationshipEvents,
    };
    item.latestPeriodActivity = getLatestPeriodActivity(item, period);

    const hasPeriodActivity = Boolean(
      item.latestPeriodActivity
      || periodGoalsCreated.length
      || periodGoalsUpdated.length
      || periodGoalsCompleted.length
      || periodMessages.length
      || periodReceived.length
      || periodSubmitted.length
      || Object.values(relationshipEvents).some(Boolean)
    );
    if (hasPeriodActivity) menteesWithActivity.add(String(getId(relationship.mentee)) || relationshipId);

    if (item.latestPeriodActivity) {
      recentActivity.push({ menteeName, relationshipId, ...item.latestPeriodActivity });
    }

    return item;
  }).sort((a, b) => parseDateValue(b.latestPeriodActivity?.at) - parseDateValue(a.latestPeriodActivity?.at));

  recentActivity.sort((a, b) => parseDateValue(b.at) - parseDateValue(a.at));

  const hasReportableActivity = Boolean(
    goalsCreatedInPeriod
    || goalsUpdatedInPeriod
    || goalsCompletedInPeriod
    || messagesInPeriod
    || feedbackReceivedInPeriod
    || feedbackSubmittedInPeriod
    || relationshipsStartedInPeriod
    || relationshipsCompletedInPeriod
    || relationshipsRespondedInPeriod
    || relationshipsArchivedInPeriod
    || relationshipsRequestedInPeriod
  );

  return {
    period,
    relationships,
    perMentee,
    recentActivity: recentActivity.slice(0, 8),
    hasReportableActivity,
    menteesWithActivity: menteesWithActivity.size,
    goalsCreatedInPeriod,
    goalsUpdatedInPeriod,
    goalsCompletedInPeriod,
    goalsCompletedTimestampUnavailable,
    messagesInPeriod,
    feedbackReceivedInPeriod,
    feedbackSubmittedInPeriod,
    averageFeedbackRatingReceivedInPeriod: feedbackReceivedInPeriod ? roundAverage(feedbackReceivedRatingSum, feedbackReceivedInPeriod) : null,
    relationshipsStartedInPeriod,
    relationshipsCompletedInPeriod,
    relationshipsRespondedInPeriod,
    relationshipsArchivedInPeriod,
    relationshipsRequestedInPeriod,
    dataCoverage: {
      goals: relationships.length ? `${relationshipsWithGoalData}/${relationships.length}` : '0/0',
      messages: relationships.length ? `${relationshipsWithMessageData}/${relationships.length}` : '0/0',
      feedback: relationships.length ? `${relationshipsWithFeedbackData}/${relationships.length}` : '0/0',
    },
  };
}
const PDF_BRAND = {
  plum: [91, 24, 61], // --plum
  deep: [64, 21, 46], // --deep-plum
  pink: [213, 47, 124], // --pink
  ink: [51, 34, 45],
  muted: [120, 107, 116],
  line: [237, 221, 229],
  soft: [251, 248, 250],
  pageTop: 18,
  contentBottom: 270,
  footerLineY: 282,
};

const PDF_LOGO = {
  width: 28,
  aspectRatio: 1191 / 595,
};

async function loadTmaLogoDataUrl() {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return null;
  try {
    const response = await fetch('/tma-logo.png');
    if (!response.ok) return null;
    const blob = await response.blob();
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

function ensurePdfSpace(doc, yRef, needed = 18) {
  if (yRef.y + needed > PDF_BRAND.contentBottom) {
    doc.addPage();
    yRef.y = PDF_BRAND.pageTop;
  }
}

function addPdfLines(doc, lines, options = {}) {
  const {
    x = 14,
    yRef,
    maxWidth = 182,
    lineHeight = 5.8,
    fontSize = 10,
    fontStyle = 'normal',
    color = PDF_BRAND.ink,
  } = options;
  doc.setFont('helvetica', fontStyle);
  doc.setFontSize(fontSize);
  doc.setTextColor(...color);
  lines.forEach((line) => {
    const text = line == null ? '' : String(line);
    const wrapped = doc.splitTextToSize(text, maxWidth);
    wrapped.forEach((wrappedLine) => {
      if (yRef.y > PDF_BRAND.contentBottom) {
        doc.addPage();
        yRef.y = PDF_BRAND.pageTop;
      }
      doc.text(wrappedLine, x, yRef.y);
      yRef.y += lineHeight;
    });
  });
}

function addPdfSection(doc, title, lines, yRef) {
  // Reserve space for the section heading band plus a small amount of body content
  // so headings are not separated awkwardly from their content at page breaks.
  ensurePdfSpace(doc, yRef, 26);
  doc.setDrawColor(...PDF_BRAND.line);
  doc.setFillColor(...PDF_BRAND.soft);
  doc.roundedRect(14, yRef.y - 5.2, 182, 8.5, 1.5, 1.5, 'FD');
  doc.setDrawColor(...PDF_BRAND.pink);
  doc.setLineWidth(0.8);
  doc.line(14.8, yRef.y - 4.2, 14.8, yRef.y + 2.2);
  doc.setLineWidth(0.2);
  addPdfLines(doc, [title], { yRef, x: 18, fontSize: 12.5, fontStyle: 'bold', lineHeight: 6.2, color: PDF_BRAND.plum });
  yRef.y += 4.5;
  addPdfLines(doc, lines, { yRef, x: 14, fontSize: 10, fontStyle: 'normal', lineHeight: 5.8, color: PDF_BRAND.ink });
  yRef.y += 5;
}

function addPdfFooters(doc) {
  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    doc.setPage(page);
    doc.setDrawColor(...PDF_BRAND.line);
    doc.setLineWidth(0.3);
    doc.line(14, PDF_BRAND.footerLineY, 196, PDF_BRAND.footerLineY);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(...PDF_BRAND.muted);
    doc.text('Mentorship Academy', 14, 287);
    doc.text(`Page ${page}`, 196, 287, { align: 'right' });
  }
  doc.setTextColor(...PDF_BRAND.ink);
}

function buildPdfLines(report) {
  const periodLabel = formatPeriodLabel(report.period);
  const overview = [
    `Mentees with activity in period: ${report.menteesWithActivity}`,
    `Relationships requested in period: ${report.relationshipsRequestedInPeriod}`,
    `Relationships responded/accepted in period: ${report.relationshipsRespondedInPeriod}`,
    `Relationships started in period: ${report.relationshipsStartedInPeriod}`,
    `Relationships completed in period: ${report.relationshipsCompletedInPeriod}`,
    `Relationships archived in period: ${report.relationshipsArchivedInPeriod}`,
    `Data coverage (goals/messages/feedback): ${report.dataCoverage.goals} / ${report.dataCoverage.messages} / ${report.dataCoverage.feedback}`,
    'Dedicated mentorship session/interaction records are unavailable in existing mentor data and are not included.',
  ];
  const goals = [
    `Goals created in period (Goal.createdAt): ${report.goalsCreatedInPeriod}`,
    `Goals updated in period (Goal.updatedAt): ${report.goalsUpdatedInPeriod}`,
    `Goals completed in period (Goal.completedAt): ${report.goalsCompletedInPeriod}`,
    report.goalsCompletedTimestampUnavailable
      ? `Completed goals without reliable completedAt timestamp (not counted as completed in period): ${report.goalsCompletedTimestampUnavailable}`
      : 'Completed goals without reliable completedAt timestamp: 0',
    'Goal completion percentage for the selected period is unavailable because existing data does not define a reliable period denominator/snapshot.',
    'Average recorded goal progress for the selected period is unavailable because progress is a current value, not a historical period metric.',
  ];
  const feedback = [
    `Feedback received by mentor in period (MentorshipFeedback.createdAt): ${report.feedbackReceivedInPeriod}`,
    `Average rating of feedback received in period: ${report.averageFeedbackRatingReceivedInPeriod == null ? 'N/A' : `${report.averageFeedbackRatingReceivedInPeriod} / 5`}`,
    `Feedback submitted by mentor in period (MentorshipFeedback.createdAt): ${report.feedbackSubmittedInPeriod}`,
  ];
  const engagement = [
    `Messages in period (Message.createdAt): ${report.messagesInPeriod}`,
    `Message data coverage: ${report.dataCoverage.messages} relationships`,
    'Some relationships may not expose messages under existing relationship status/access rules; unavailable message data is not counted.',
  ];
  const recent = report.recentActivity.length
    ? report.recentActivity.map((item) => `${formatDateTime(item.at)} — ${item.menteeName}: ${item.text}`)
    : ['No recent mentorship activity was found within the selected period.'];
  const perMentee = report.perMentee.length
    ? report.perMentee.flatMap((item) => {
      const partial = [item.detail.goalsError && 'goals', item.detail.messagesError && 'messages', item.detail.feedbackError && 'feedback'].filter(Boolean).join(', ');
      return [
        `${item.menteeName} (${formatLabel(item.relationship?.status || 'Unknown')} relationship, current status context)`,
        `  Goals created/updated/completed in period: ${item.periodGoalsCreatedCount} / ${item.periodGoalsUpdatedCount} / ${item.periodGoalsCompletedCount}`,
        `  Messages in period: ${item.detail.messagesError ? 'Unavailable' : item.periodMessagesCount}`,
        `  Feedback received/submitted in period: ${item.detail.feedbackError ? 'Unavailable' : item.periodFeedbackReceivedCount} / ${item.detail.feedbackError ? 'Unavailable' : item.periodFeedbackSubmittedCount}`,
        `  Relationship events in period: requested ${item.relationshipEvents.requested ? 'yes' : 'no'}, responded ${item.relationshipEvents.responded ? 'yes' : 'no'}, started ${item.relationshipEvents.started ? 'yes' : 'no'}, completed ${item.relationshipEvents.completed ? 'yes' : 'no'}, archived ${item.relationshipEvents.archived ? 'yes' : 'no'}`,
        `  Latest activity in period: ${item.latestPeriodActivity ? formatDateTime(item.latestPeriodActivity.at) : 'None'}`,
        partial ? `  Partial/unavailable data: ${partial}` : '  Partial/unavailable data: none reported',
        item.completedWithoutReliableTimestampCount ? `  Completed goals without reliable completedAt timestamp: ${item.completedWithoutReliableTimestampCount}` : null,
      ].filter(Boolean);
    })
    : ['No mentor-visible relationships are available for this report.'];

  return { periodLabel, overview, goals, feedback, engagement, recent, perMentee };
}

async function generateReportPdf(report, mentorName) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const yRef = { y: PDF_BRAND.pageTop };
  const generatedAt = new Date().toLocaleString();
  const { periodLabel, overview, goals, feedback, engagement, recent, perMentee } = buildPdfLines(report);
  const logoDataUrl = await loadTmaLogoDataUrl();

  const logoWidth = PDF_LOGO.width;
  const logoHeight = logoWidth / PDF_LOGO.aspectRatio;
  const headerX = logoDataUrl ? 46 : 14;
  const headerWidth = logoDataUrl ? 150 : 182;

  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, 'PNG', 14, yRef.y - 1, logoWidth, logoHeight);
    } catch {
      // Keep text-based report generation resilient if logo embedding fails.
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  doc.setTextColor(...PDF_BRAND.deep);
  doc.text('TMA', headerX, yRef.y + 4);
  doc.setFontSize(15);
  doc.setTextColor(...PDF_BRAND.plum);
  doc.text('Mentor Report', headerX, yRef.y + 11.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(...PDF_BRAND.muted);
  doc.text('Official mentorship report', headerX, yRef.y + 16.8);

  yRef.y = PDF_BRAND.pageTop + Math.max(logoDataUrl ? logoHeight : 0, 18) + 2.5;

  doc.setDrawColor(...PDF_BRAND.line);
  doc.setLineWidth(0.4);
  doc.line(14, yRef.y, 196, yRef.y);
  doc.setDrawColor(...PDF_BRAND.pink);
  doc.setLineWidth(1);
  doc.line(14, yRef.y, 60, yRef.y);
  doc.setLineWidth(0.2);
  yRef.y += 8;

  addPdfLines(doc, [
    `Mentor name: ${mentorName || 'Mentor'}`,
    `Reporting period: ${periodLabel}`,
    `Generated date: ${generatedAt}`,
  ], { yRef, x: 14, maxWidth: headerWidth, fontSize: 10.5, fontStyle: 'normal', lineHeight: 6.2, color: PDF_BRAND.ink });

  yRef.y += 1;
  doc.setFillColor(...PDF_BRAND.soft);
  doc.setDrawColor(...PDF_BRAND.line);
  doc.roundedRect(14, yRef.y, 182, 12, 1.5, 1.5, 'FD');
  yRef.y += 5.2;
  addPdfLines(doc, [
    'Scope: Data visible to the authenticated mentor only. Generated on demand from existing mentor-scoped APIs; no admin or academy-wide data included.',
  ], { yRef, x: 17, maxWidth: 176, fontSize: 9.5, fontStyle: 'normal', lineHeight: 5.2, color: PDF_BRAND.muted });
  yRef.y += 7;

  addPdfSection(doc, '1. Mentorship Overview', overview, yRef);
  addPdfSection(doc, '2. Goals & Development Progress', goals, yRef);
  addPdfSection(doc, '3. Feedback', feedback, yRef);
  addPdfSection(doc, '4. Engagement / Messages', engagement, yRef);
  addPdfSection(doc, '5. Recent Activity', recent, yRef);
  addPdfSection(doc, '6. Per-Mentee Progress', perMentee, yRef);

  addPdfFooters(doc);

  const safeStart = report.period?.startInput || 'start';
  const safeEnd = report.period?.endInput || 'end';
  doc.save(`mentor-report-${safeStart}-to-${safeEnd}.pdf`);
}

export default function MentorReportsPage() {
  const { user } = useAuth();
  const [raw, setRaw] = useState(EMPTY_RAW_STATE);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [appliedPeriod, setAppliedPeriod] = useState(null);
  const [validationError, setValidationError] = useState('');
  const [pdfNotice, setPdfNotice] = useState('');
  const [pdfError, setPdfError] = useState('');

  const loadReports = useCallback(async () => {
    setRaw((current) => ({ ...current, loading: true, error: '' }));
    try {
      const [relationshipsResult, requestsResult] = await Promise.allSettled([
        mentorshipService.getMentorMentorshipRelationships(),
        mentorshipService.getMentorMentorshipRequests(),
      ]);

      if (relationshipsResult.status !== 'fulfilled') {
        throw relationshipsResult.reason;
      }

      const relationships = relationshipsResult.value.relationships || [];
      const pendingRequests = requestsResult.status === 'fulfilled'
        ? (requestsResult.value.relationships || []).filter((relationship) => relationship.status === 'PENDING')
        : [];

      const detailEntries = await Promise.all(relationships.map(async (relationship) => {
        const relationshipId = String(getId(relationship));
        const [goalsResult, messagesResult, feedbackResult] = await Promise.allSettled([
          goalService.getMentorGoals(relationshipId),
          messageService.getMentorMessages(relationshipId),
          feedbackService.listRelationshipFeedback(relationshipId),
        ]);

        return [relationshipId, {
          goals: goalsResult.status === 'fulfilled' ? (goalsResult.value.goals || []) : [],
          goalsError: goalsResult.status === 'rejected'
            ? (goalsResult.reason?.response?.data?.message || 'Goals unavailable')
            : '',
          messages: messagesResult.status === 'fulfilled' ? (messagesResult.value.messages || []) : [],
          messagesError: messagesResult.status === 'rejected'
            ? (messagesResult.reason?.response?.data?.message || 'Messages unavailable')
            : '',
          feedback: feedbackResult.status === 'fulfilled' ? (feedbackResult.value.feedback || []) : [],
          feedbackError: feedbackResult.status === 'rejected'
            ? (feedbackResult.reason?.response?.data?.message || 'Feedback unavailable')
            : '',
        }];
      }));

      setRaw({
        loading: false,
        error: '',
        relationships,
        pendingRequests,
        pendingRequestsError: requestsResult.status === 'rejected'
          ? (requestsResult.reason?.response?.data?.message || 'Pending requests could not be loaded.')
          : '',
        details: Object.fromEntries(detailEntries),
        loadedAt: new Date().toISOString(),
      });
    } catch (error) {
      setRaw({
        ...EMPTY_RAW_STATE,
        loading: false,
        error: error?.response?.data?.message || 'Could not load your mentor reports.',
      });
    }
  }, []);

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  const report = useMemo(() => {
    const mentorId = String(getId(user));
    return buildPeriodReport(raw, mentorId, appliedPeriod);
  }, [appliedPeriod, raw, user]);

  function handleGenerate(event) {
    event.preventDefault();
    setPdfNotice('');
    setPdfError('');
    const error = validateRange(startDate, endDate);
    if (error) {
      setValidationError(error);
      setAppliedPeriod(null);
      return;
    }
    setValidationError('');
    setAppliedPeriod({
      startInput: startDate,
      endInput: endDate,
      start: startOfLocalDay(startDate),
      end: endOfLocalDay(endDate),
    });
  }

  async function handleDownloadPdf() {
    setPdfNotice('');
    setPdfError('');
    if (!report || raw.loading) return;
    try {
      await generateReportPdf(report, getPersonName(user, 'Mentor'));
      setPdfNotice('PDF report generated and downloaded.');
    } catch (error) {
      setPdfError(error?.message || 'Could not generate the PDF report.');
    }
  }

  const canDownloadPdf = Boolean(report && appliedPeriod && !raw.loading && !raw.error);
  const periodLabel = appliedPeriod ? formatPeriodLabel(appliedPeriod) : 'Not generated';

  return (
    <section className="mentor-dashboard">
      <header className="mentor-dashboard-welcome">
        <div>
          <span className="eyebrow">MENTOR ACCOUNT</span>
          <h1>Reports</h1>
          <p>Generate a read-only mentor report for a selected period using data visible only to you.</p>
        </div>
        <button className="button button-primary" type="button" onClick={loadReports} disabled={raw.loading}>
          {raw.loading ? 'Refreshing…' : 'Refresh data'}
        </button>
      </header>

      <Section eyebrow="Date range" title="Generate report by period">
        <form onSubmit={handleGenerate} style={{ display: 'grid', gap: '12px' }}>
          <div style={{ display: 'grid', gap: '12px', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', alignItems: 'end' }}>
            <label style={{ display: 'grid', gap: '6px' }}>
              <span>Start Date</span>
              <input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} disabled={raw.loading} />
            </label>
            <label style={{ display: 'grid', gap: '6px' }}>
              <span>End Date</span>
              <input type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} disabled={raw.loading} />
            </label>
            <div>
              <button className="button button-primary" type="submit" disabled={raw.loading}>Generate Report</button>
            </div>
          </div>
          <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
            <p style={{ margin: 0 }}><strong>Report Period:</strong> {periodLabel}</p>
            <button className="button button-secondary" type="button" onClick={handleDownloadPdf} disabled={!canDownloadPdf}>
              Download PDF
            </button>
          </div>
          {validationError ? <p className="mentor-dashboard-error mentor-dashboard-action-message" role="alert">{validationError}</p> : null}
          {!appliedPeriod && !validationError ? (
            <p className="mentor-dashboard-empty">Select a start and end date, then generate a report for that period. End date cannot be in the future.</p>
          ) : null}
          {pdfNotice ? <p className="mentor-dashboard-notice" role="status">{pdfNotice}</p> : null}
          {pdfError ? <p className="mentor-dashboard-error mentor-dashboard-action-message" role="alert">{pdfError}</p> : null}
        </form>
      </Section>

      {raw.loading ? (
        <p className="mentor-dashboard-state" role="status">Loading mentor-visible report data…</p>
      ) : null}

      {raw.error ? (
        <div className="mentor-dashboard-error mentor-dashboard-action-message" role="alert">
          <span>{raw.error}</span>
          <button className="mentor-dashboard-text-link" type="button" onClick={loadReports}>Try again</button>
        </div>
      ) : null}

      {!raw.loading && !raw.error && appliedPeriod && report ? (
        <>
          {!report.hasReportableActivity ? (
            <Section eyebrow="Selected period" title="No reportable activity">
              <p className="mentor-dashboard-empty">No reportable activity was found for this period.</p>
              <p className="mentor-dashboard-empty" style={{ marginTop: '8px' }}>
                Period-based metrics use existing timestamps only (messages/feedback createdAt, goal createdAt/updatedAt/completedAt, relationship requestedAt/respondedAt/startedAt/completedAt/archivedAt). Metrics without reliable period timestamps are unavailable.
              </p>
            </Section>
          ) : null}

          <div className="mentor-dashboard-stats" aria-label="Mentor report summary for selected period">
            <StatCard label="Mentees with activity" value={report.menteesWithActivity} note="Unique mentees with reportable activity in selected period" tone="active" />
            <StatCard label="Relationships started" value={report.relationshipsStartedInPeriod} note={`Completed ${report.relationshipsCompletedInPeriod} · Responded ${report.relationshipsRespondedInPeriod}`} tone="active" />
            <StatCard label="Goals created" value={report.goalsCreatedInPeriod} note={`Updated ${report.goalsUpdatedInPeriod} · Completed ${report.goalsCompletedInPeriod}`} tone="pending" />
            <StatCard label="Messages in period" value={report.messagesInPeriod} note={`Coverage ${report.dataCoverage.messages} relationships`} tone="completed" />
            <StatCard label="Feedback received" value={report.feedbackReceivedInPeriod} note={report.averageFeedbackRatingReceivedInPeriod == null ? 'Average rating unavailable' : `Avg rating ${report.averageFeedbackRatingReceivedInPeriod}/5`} tone="active" />
            <StatCard label="Feedback submitted" value={report.feedbackSubmittedInPeriod} note={`Coverage ${report.dataCoverage.feedback} relationships`} tone="default" />
          </div>

          {raw.pendingRequestsError ? (
            <p className="mentor-dashboard-error mentor-dashboard-action-message" role="alert">
              Pending requests could not be fully loaded ({raw.pendingRequestsError}). Pending request counts are not shown as period metrics because request-period timestamps are not reliably exposed by existing mentor-visible data.
            </p>
          ) : null}
          <div className="mentor-dashboard-grid" style={{ marginBottom: '16px' }}>
            <Section eyebrow="1. Overview" title="Mentorship overview">
              <ul className="mentor-dashboard-goal-list">
                <li><div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 0' }}><span>Mentees with activity in period</span><strong>{report.menteesWithActivity}</strong></div></li>
                <li><div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 0' }}><span>Relationships requested in period (requestedAt)</span><strong>{report.relationshipsRequestedInPeriod}</strong></div></li>
                <li><div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 0' }}><span>Relationships responded/accepted in period (respondedAt)</span><strong>{report.relationshipsRespondedInPeriod}</strong></div></li>
                <li><div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 0' }}><span>Relationships started in period (startedAt)</span><strong>{report.relationshipsStartedInPeriod}</strong></div></li>
                <li><div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 0' }}><span>Relationships completed in period (completedAt)</span><strong>{report.relationshipsCompletedInPeriod}</strong></div></li>
                <li><div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 0' }}><span>Relationships archived in period (archivedAt)</span><strong>{report.relationshipsArchivedInPeriod}</strong></div></li>
              </ul>
              <p className="mentor-dashboard-empty" style={{ marginTop: '12px' }}>
                Dedicated mentorship session/interaction records are unavailable in existing mentor data. Message activity is reported in the engagement section where accessible.
              </p>
            </Section>

            <Section eyebrow="2. Progress" title="Goals & development progress">
              <ul className="mentor-dashboard-goal-list">
                <li><div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 0' }}><span>Goals created in period (createdAt)</span><strong>{report.goalsCreatedInPeriod}</strong></div></li>
                <li><div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 0' }}><span>Goals updated in period (updatedAt)</span><strong>{report.goalsUpdatedInPeriod}</strong></div></li>
                <li><div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 0' }}><span>Goals completed in period (completedAt)</span><strong>{report.goalsCompletedInPeriod}</strong></div></li>
                <li><div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 0' }}><span>Completed goals without reliable completedAt</span><strong>{report.goalsCompletedTimestampUnavailable}</strong></div></li>
              </ul>
              <p className="mentor-dashboard-empty" style={{ marginTop: '12px' }}>
                Goal completion percentage and average recorded goal progress are unavailable for a selected period because existing goal data provides current progress/status values, not a reliable historical period snapshot/denominator. Goal data coverage: {report.dataCoverage.goals} relationships.
              </p>
            </Section>

            <Section eyebrow="3. Feedback" title="Feedback">
              <ul className="mentor-dashboard-goal-list">
                <li><div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 0' }}><span>Feedback received by you in period (createdAt)</span><strong>{report.feedbackReceivedInPeriod}</strong></div></li>
                <li><div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 0' }}><span>Average feedback rating received in period</span><strong>{report.averageFeedbackRatingReceivedInPeriod == null ? 'N/A' : `${report.averageFeedbackRatingReceivedInPeriod} / 5`}</strong></div></li>
                <li><div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 0' }}><span>Feedback submitted by you in period (createdAt)</span><strong>{report.feedbackSubmittedInPeriod}</strong></div></li>
              </ul>
              <p className="mentor-dashboard-empty" style={{ marginTop: '12px' }}>
                Feedback data coverage: {report.dataCoverage.feedback} relationships. Only participant-visible relationship feedback from existing mentor-scoped access is included.
              </p>
            </Section>

            <Section eyebrow="4. Engagement" title="Engagement / Messages">
              <ul className="mentor-dashboard-goal-list">
                <li><div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 0' }}><span>Messages in period (createdAt)</span><strong>{report.messagesInPeriod}</strong></div></li>
                <li><div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 0' }}><span>Message data coverage</span><strong>{report.dataCoverage.messages}</strong></div></li>
              </ul>
              <p className="mentor-dashboard-empty" style={{ marginTop: '12px' }}>
                Some relationships may not expose messages under existing relationship status/access rules (for example, archived relationships). Unavailable message data is not counted and is reported as partial/unavailable.
              </p>
            </Section>

            <Section eyebrow="5. Activity" title="Recent activity">
              {report.recentActivity.length === 0 ? (
                <p className="mentor-dashboard-empty">No recent mentorship activity was found within the selected period.</p>
              ) : (
                <ul className="mentor-dashboard-message-list">
                  {report.recentActivity.map((item, index) => (
                    <li key={`${item.relationshipId}-${item.at}-${index}`}>
                      <Link to={`/mentor/mentorship/relationships/${item.relationshipId}`}>
                        <span className="mentor-dashboard-message-copy">
                          <strong>{item.menteeName}</strong>
                          <span>{item.text}</span>
                        </span>
                        <time>{formatDateTime(item.at)}</time>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section eyebrow="6. By mentee" title="Per-mentee progress">
              {report.perMentee.length === 0 ? (
                <p className="mentor-dashboard-empty">No mentor-visible relationships are available for this report.</p>
              ) : (
                <div className="mentor-dashboard-people-list">
                  {report.perMentee.map((item) => (
                    <article className="mentor-dashboard-person" key={item.relationshipId}>
                      <div className="mentor-dashboard-person-header">
                        <div className="mentor-dashboard-person-copy">
                          <h3>{item.menteeName}</h3>
                          <span className={`mentor-dashboard-status mentor-dashboard-status--${item.relationship.status === 'ACTIVE' ? 'active' : 'pending'}`}>
                            {formatLabel(item.relationship.status)} (current)
                          </span>
                        </div>
                      </div>
                      <div className="mentor-dashboard-person-progress" style={{ display: 'grid', gap: '4px' }}>
                        <span>Goals created/updated/completed in period: {item.periodGoalsCreatedCount} / {item.periodGoalsUpdatedCount} / {item.periodGoalsCompletedCount}</span>
                        <span>Messages in period: {item.detail.messagesError ? 'Unavailable' : item.periodMessagesCount}</span>
                        <span>Feedback received/submitted in period: {item.detail.feedbackError ? `Unavailable / ${item.detail.feedbackError ? 'Unavailable' : item.periodFeedbackSubmittedCount}` : `${item.periodFeedbackReceivedCount} / ${item.periodFeedbackSubmittedCount}`}</span>
                        <span>Relationship events in period: {[item.relationshipEvents.requested && 'requested', item.relationshipEvents.responded && 'responded', item.relationshipEvents.started && 'started', item.relationshipEvents.completed && 'completed', item.relationshipEvents.archived && 'archived'].filter(Boolean).join(', ') || 'None'}</span>
                        <span>Latest activity in period: {item.latestPeriodActivity ? formatDateTime(item.latestPeriodActivity.at) : 'None'}</span>
                        {(item.detail.goalsError || item.detail.messagesError || item.detail.feedbackError) ? (
                          <span>Partial/unavailable data: {[item.detail.goalsError && 'goals', item.detail.messagesError && 'messages', item.detail.feedbackError && 'feedback'].filter(Boolean).join(', ')}.</span>
                        ) : null}
                        {item.completedWithoutReliableTimestampCount ? (
                          <span>Completed goals without reliable completedAt timestamp: {item.completedWithoutReliableTimestampCount} (not counted as completed in period).</span>
                        ) : null}
                      </div>
                      <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                        <Link className="mentor-dashboard-text-link" to={`/mentor/mentorship/relationships/${item.relationshipId}`}>View relationship <span aria-hidden="true">→</span></Link>
                        <Link className="mentor-dashboard-text-link" to={`/mentor/mentorship/relationships/${item.relationshipId}/goals`}>Review goals <span aria-hidden="true">→</span></Link>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </Section>
          </div>

          <Section eyebrow="Notes" title="Report scope and limitations">
            <ul className="mentor-dashboard-goal-list">
              <li><div style={{ padding: '8px 0' }}>Report generated on demand for the selected period from existing mentor-visible relationship, goal, message, and feedback data. No report snapshots are stored.</div></li>
              <li><div style={{ padding: '8px 0' }}>Timestamp semantics used: relationship requestedAt/respondedAt/startedAt/completedAt/archivedAt; goal createdAt/updatedAt/completedAt; message createdAt; feedback createdAt.</div></li>
              <li><div style={{ padding: '8px 0' }}>Metrics requiring unavailable or unreliable period timestamps (including dedicated session records and historical goal-progress snapshots) are marked unavailable rather than estimated.</div></li>
            </ul>
          </Section>
        </>
      ) : null}
    </section>
  );
}
