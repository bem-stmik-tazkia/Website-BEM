export type FeedbackSource = "agenda" | "registration" | "certificate";

export interface StudentFeedbackRecord {
  id: string;
  agenda_id: string | null;
  template_id: string | null;
  certificate_id: string | null;
  application_id: string | null;
  user_id: string;
  rating: number;
  comment: string;
  suggestion: string | null;
  is_anonymous: boolean;
  role_label: string | null;
  source: FeedbackSource;
  created_at: string;
  updated_at: string;
}

export interface AgendaFeedbackAggregate {
  totalCount: number;
  averageRating: number;
  ratingCounts: Record<1 | 2 | 3 | 4 | 5, number>;
}

export interface AdminFeedbackEntry {
  id: string;
  agenda_id: string | null;
  template_id: string | null;
  certificate_id: string | null;
  application_id: string | null;
  rating: number;
  comment: string;
  suggestion: string | null;
  is_anonymous: boolean;
  display_name: string;
  role_label: string | null;
  source: FeedbackSource;
  created_at: string;
  updated_at: string;
}
