import { getCachedAgenda } from "@/app/(public)/actions/public-data";
import { AgendaKegiatan } from "@/types/agenda";
import { classifyWibEventStatus, isDeadlinePassedJakarta } from "@/lib/registration-validation";
import EventVolunteer from "./EventVolunteer";

export default async function EventVolunteerServer() {
  const agendas = (await getCachedAgenda()) as AgendaKegiatan[];
  const publishedAgendas = agendas.filter((a) => a.is_published);
  const now = new Date();

  const liveEvents: AgendaKegiatan[] = [];
  const upcomingEvents: AgendaKegiatan[] = [];
  const pastEvents: AgendaKegiatan[] = [];
  const volunteerOpportunities: AgendaKegiatan[] = [];

  for (const agenda of publishedAgendas) {
    if (agenda.type === "event" || agenda.type === "lomba") {
      const phase = classifyWibEventStatus(agenda, now);
      if (phase === "past") {
        pastEvents.push(agenda);
      } else if (phase === "live") {
        liveEvents.push(agenda);
      } else {
        upcomingEvents.push(agenda);
      }
    } else if (agenda.type === "volunteer") {
      if (!isDeadlinePassedJakarta(agenda.deadline, now)) {
        volunteerOpportunities.push(agenda);
      }
    }
  }

  return (
    <EventVolunteer
      showHeader={false}
      liveEvents={liveEvents}
      upcomingEvents={upcomingEvents}
      volunteerOpportunities={volunteerOpportunities}
      pastEvents={pastEvents}
    />
  );
}
