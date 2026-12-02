import React from 'react';
import { Clock } from 'lucide-react';
import { useLocale } from '../../contexts/LocaleContext';

interface PhaseNoticeProps {
  title: string;
  summary: string;
  phaseLabel?: string;
  plannedCapabilities: string[];
  architectureNotes: Array<{ label: string; detail: string }>;
}

export function PhaseNotice({
  title,
  summary,
  phaseLabel,
  plannedCapabilities,
  architectureNotes,
}: PhaseNoticeProps) {
  const { t } = useLocale();

  return (
    <section
      aria-labelledby="phase-notice-heading"
      className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-xl p-6 lg:p-8"
    >
      <div className="flex flex-wrap items-center gap-2 text-xs text-[#8A796B] mb-2">
        <Clock className="w-3.5 h-3.5 text-[#B8965E]" aria-hidden="true" />
        <span className="font-medium text-[#9A7944]">{phaseLabel ?? t.comingNextPhase}</span>
        <span aria-hidden="true">·</span>
        <span>Phase 1A Foundation Only</span>
      </div>

      <h2 id="phase-notice-heading" className="text-2xl lg:text-3xl font-semibold text-[#2B211A] mb-3">
        {title}
      </h2>
      <p className="text-sm text-[#635347] max-w-3xl leading-relaxed mb-8">{summary}</p>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 pt-6 border-t border-[#E5DBCC]">
        <div>
          <h3 className="text-sm font-semibold text-[#2B211A] mb-3">
            Scheduled Capabilities
          </h3>
          <ul className="space-y-2.5 text-sm text-[#635347]">
            {plannedCapabilities.map((item, idx) => (
              <li key={item} className="flex items-start gap-3">
                <span className="font-mono text-xs text-[#9A7944] pt-0.5 tabular-nums">
                  {String(idx + 1).padStart(2, '0')}.
                </span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h3 className="text-sm font-semibold text-[#2B211A] mb-3">
            Foundation Prepared in Phase 1A
          </h3>
          <dl className="divide-y divide-[#EDE4D6]">
            {architectureNotes.map((note) => (
              <div key={note.label} className="py-2.5 first:pt-0 last:pb-0">
                <dt className="text-xs font-medium text-[#2B211A]">{note.label}</dt>
                <dd className="text-xs text-[#635347] mt-0.5 leading-relaxed">{note.detail}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}
