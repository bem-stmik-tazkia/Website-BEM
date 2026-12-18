import test from "node:test";
import assert from "node:assert/strict";
import {
  canSubmitAgendaFeedback,
  computeFeedbackAggregateStats,
  formatFeedbackDisplayName,
  isAgendaFeedbackWindowOpen,
  isCertificateFeedbackRequired,
  isCertificateFeedbackUnlocked,
  isMissingFeedbackSchemaError,
  validateFeedbackSubmission,
} from "../src/lib/feedback-utils";

test("validateFeedbackSubmission enforces integer 1-5 stars and min 5 chars meaningful comment", () => {
  assert.equal(validateFeedbackSubmission({ rating: 0, comment: "Bagus sekali acaranya" }).ok, false);
  assert.equal(validateFeedbackSubmission({ rating: 6, comment: "Bagus sekali acaranya" }).ok, false);
  assert.equal(validateFeedbackSubmission({ rating: 5, comment: "Ok" }).ok, false);

  // Tolak spam pengulangan huruf/simbol seperti "hhhyhh", "aaaaaa", "......", atau saran "hhh"
  assert.equal(validateFeedbackSubmission({ rating: 5, comment: "hhhyhh" }).ok, false);
  assert.equal(validateFeedbackSubmission({ rating: 5, comment: "aaaaaa" }).ok, false);
  assert.equal(validateFeedbackSubmission({ rating: 5, comment: "......" }).ok, false);
  assert.equal(
    validateFeedbackSubmission({
      rating: 5,
      comment: "Acaranya seru dan tertata",
      suggestion: "hhh",
    }).ok,
    false
  );

  // Kata nyata pendek & multibahasa tetap lolos
  assert.equal(validateFeedbackSubmission({ rating: 5, comment: "Bagus" }).ok, true);
  assert.equal(validateFeedbackSubmission({ rating: 5, comment: "素晴らしいイベント" }).ok, true);

  assert.equal(isMissingFeedbackSchemaError({ code: "PGRST202" }), true);

  const valid = validateFeedbackSubmission({
    rating: 5,
    comment: "  Acaranya seru\x00 dan bermanfaat!  ",
    suggestion: "  Sound system bisa ditingkatkan  ",
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.rating, 5);
    assert.equal(valid.comment, "Acaranya seru dan bermanfaat!");
    assert.equal(valid.suggestion, "Sound system bisa ditingkatkan");
  }
});

test("isAgendaFeedbackWindowOpen opens only when published event is live, past, or documentation", () => {
  const now = new Date("2026-12-11T10:00:00+07:00");

  assert.equal(
    isAgendaFeedbackWindowOpen(
      {
        type: "event",
        date: "2026-12-20",
        end_date: null,
        time_range: "09:00 - 15:00 WIB",
        deadline: null,
        is_published: true,
      },
      now
    ),
    false
  );

  assert.equal(
    isAgendaFeedbackWindowOpen(
      {
        type: "lomba",
        date: "2026-12-11",
        end_date: null,
        time_range: "08:00 - 17:00 WIB",
        deadline: null,
        is_published: true,
      },
      now
    ),
    true
  );

  assert.equal(
    isAgendaFeedbackWindowOpen(
      {
        type: "dokumentasi",
        date: "2026-12-25",
        end_date: null,
        time_range: null,
        deadline: null,
        is_published: true,
      },
      now
    ),
    true
  );

  assert.equal(
    isAgendaFeedbackWindowOpen(
      {
        type: "lomba",
        date: "2026-12-01",
        end_date: null,
        time_range: null,
        deadline: null,
        is_published: false,
      },
      now
    ),
    false
  );
});

test("isCertificateFeedbackUnlocked enforces gate per template and unlocks across matching agenda or certificate", () => {
  const baseCert = {
    id: "cert-1",
    agenda_id: "agenda-1",
    template_id: "tpl-1",
    status: "issued" as const,
    render_snapshot: { require_feedback: true },
  };

  assert.equal(
    isCertificateFeedbackUnlocked({
      cert: baseCert,
      feedbacks: [],
      feedbackSchemaReady: true,
    }),
    false
  );

  // Unlock automatically if user already submitted feedback on the event/lomba page
  assert.equal(
    isCertificateFeedbackUnlocked({
      cert: baseCert,
      feedbacks: [
        {
          id: "fb-1",
          agenda_id: "agenda-1",
          template_id: null,
          certificate_id: null,
          application_id: null,
          user_id: "u1",
          rating: 5,
          comment: "Sangat bagus!",
          suggestion: null,
          is_anonymous: false,
          role_label: "Peserta",
          source: "agenda",
          created_at: "2026-12-11T10:00:00Z",
          updated_at: "2026-12-11T10:00:00Z",
        },
      ],
      feedbackSchemaReady: true,
    }),
    true
  );

  // Optional templates bypass gate
  assert.equal(
    isCertificateFeedbackUnlocked({
      cert: {
        ...baseCert,
        render_snapshot: { require_feedback: false },
      },
      feedbacks: [],
      feedbackSchemaReady: true,
    }),
    true
  );

  assert.equal(isCertificateFeedbackRequired(baseCert, false), false);

  // Graceful fallback when migration hasn't run yet
  assert.equal(
    isCertificateFeedbackUnlocked({
      cert: baseCert,
      feedbacks: [],
      feedbackSchemaReady: false,
    }),
    true
  );
});

test("computeFeedbackAggregateStats and formatFeedbackDisplayName protect anonymity", () => {
  const stats = computeFeedbackAggregateStats([
    { rating: 5 },
    { rating: 4 },
    { rating: 5 },
    { rating: 4 },
  ]);
  assert.equal(stats.totalCount, 4);
  assert.equal(stats.averageRating, 4.5);
  assert.equal(stats.ratingCounts[5], 2);
  assert.equal(stats.ratingCounts[4], 2);

  assert.equal(
    formatFeedbackDisplayName({ is_anonymous: true, reviewer_name: "Rahasia" }),
    "Anonim"
  );
  assert.equal(
    formatFeedbackDisplayName({ is_anonymous: false, reviewer_name: "Ahmad Fauzi" }),
    "Ahmad Fauzi"
  );
});

test("canSubmitAgendaFeedback restricts volunteer programs to accepted/certified participants while keeping events open", () => {
  // Volunteer after deadline: non-participant / rejected applicant must be blocked
  assert.equal(
    canSubmitAgendaFeedback({
      agendaType: "volunteer",
      windowOpen: true,
      isAcceptedParticipant: false,
      hasEligibleCertificate: false,
    }),
    false
  );

  // Accepted volunteer can submit feedback regardless of date/deadline window
  assert.equal(
    canSubmitAgendaFeedback({
      agendaType: "volunteer",
      windowOpen: false,
      isAcceptedParticipant: true,
      hasEligibleCertificate: false,
    }),
    true
  );

  // Volunteer manual certificate holder (no application row) is allowed once certificate is issued
  assert.equal(
    canSubmitAgendaFeedback({
      agendaType: "volunteer",
      windowOpen: true,
      isAcceptedParticipant: false,
      hasEligibleCertificate: true,
    }),
    true
  );

  // Lomba & event remain open to any logged-in student (with or without certificate) once window opens
  assert.equal(
    canSubmitAgendaFeedback({
      agendaType: "lomba",
      windowOpen: true,
      isAcceptedParticipant: false,
      hasEligibleCertificate: false,
    }),
    true
  );
  assert.equal(
    canSubmitAgendaFeedback({
      agendaType: "event",
      windowOpen: true,
      isAcceptedParticipant: false,
      hasEligibleCertificate: false,
    }),
    true
  );
  assert.equal(
    canSubmitAgendaFeedback({
      agendaType: "event",
      windowOpen: false,
      isAcceptedParticipant: false,
      hasEligibleCertificate: false,
    }),
    false
  );
});
