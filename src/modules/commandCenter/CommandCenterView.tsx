import React from 'react';
import { EmptyState, PageHeader, Panel } from '../../components/ui/primitives';
import type { ModuleViewProps } from '../types';

export default function CommandCenterView({ hotel }: ModuleViewProps) {
  return (
    <div className="space-y-6">
      <PageHeader eyebrow={hotel.name} title="Centre de commande" />
      <Panel><EmptyState title="Module à développer" /></Panel>
    </div>
  );
}
