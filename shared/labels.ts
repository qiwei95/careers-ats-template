export const APPLICATION_STATUSES = [
  "new",
  "reviewing",
  "shortlisted",
  "interview_scheduled",
  "interviewed",
  "hired",
  "rejected",
  "withdrawn",
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  new: "New application",
  reviewing: "Under review",
  shortlisted: "Shortlist",
  interview_scheduled: "Interview scheduled",
  interviewed: "Interviewed",
  hired: "Hired",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};

export const INTERVIEW_STATUSES = [
  "scheduled",
  "confirmed",
  "reschedule_requested",
  "cancelled",
  "completed",
  "no_show",
] as const;
export type InterviewStatus = (typeof INTERVIEW_STATUSES)[number];

export const INTERVIEW_STATUS_LABELS: Record<InterviewStatus, string> = {
  scheduled: "Scheduled",
  confirmed: "Confirmed by candidate",
  reschedule_requested: "Reschedule requested",
  cancelled: "Cancelled",
  completed: "Completed",
  no_show: "Candidate did not attend",
};

export const ROLES = ["admin", "hod", "interviewer"] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_LABELS: Record<Role, string> = {
  admin: "Admin / HR",
  hod: "HOD",
  interviewer: "Interviewer",
};

export const JOB_STATUS_LABELS = {
  draft: "Draft",
  open: "Open",
  closed: "Closed",
} as const;

export const EMPLOYMENT_TYPES = {
  full_time: "Full-time",
  part_time: "Part-time",
  internship: "Internship",
  contract: "Contract",
} as const;

export const RECOMMENDATION_LABELS = {
  recommend: "Recommend hiring",
  not_recommend: "Do not recommend",
  undecided: "Undecided",
} as const;
