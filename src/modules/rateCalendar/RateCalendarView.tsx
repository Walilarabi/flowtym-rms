import React from 'react';
import { EmptyState, PageHeader, Panel } from '../../components/ui/primitives';
import type { ModuleViewProps } from '../types';

export default function RateCalendarView({ hotel }: ModuleViewProps) {
  return (
    <div className="space-y-6">
      <PageHeader eyebrow={hotel.name} title="Calendrier tarifaire" />
      <Panel><EmptyState title="Module à développer" /></Panel>
    </div>
  );
}
