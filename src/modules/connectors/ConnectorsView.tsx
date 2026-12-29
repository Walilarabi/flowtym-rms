import React from 'react';
import { EmptyState, PageHeader, Panel } from '../../components/ui/primitives';
import type { ModuleViewProps } from '../types';

export default function ConnectorsView({ hotel }: ModuleViewProps) {
  return (
    <div className="space-y-6">
      <PageHeader eyebrow={hotel.name} title="Connecteurs PMS / CM" />
      <Panel><EmptyState title="Module à développer" /></Panel>
    </div>
  );
}
