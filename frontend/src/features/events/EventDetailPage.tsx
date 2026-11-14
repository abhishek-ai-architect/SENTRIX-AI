import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Code, Database, Globe, Radio, Shield, Terminal } from 'lucide-react';
import { ErrorState } from '@/components/ui/ErrorState';
import { PremiumButton } from '@/components/ui/PremiumButton';
import {
  PremiumCard,
  PremiumCardBody,
  PremiumCardHeader,
} from '@/components/ui/PremiumCard';
import { SeverityBadge } from '@/components/ui/SeverityBadge';
import { SkeletonLoader } from '@/components/ui/SkeletonLoader';
import { api } from '@/services/api/apiClient';

export const EventDetailPage: React.FC = () => {
  const { eventId } = useParams<{ eventId: string }>();
  const navigate = useNavigate();

  const { data: event, isLoading, error } = useQuery({
    queryKey: ['securityEvent', eventId],
    queryFn: () => api.getEvent(eventId!),
    enabled: !!eventId,
  });

  if (isLoading) {
    return (
      <div className="space-y-4">
        <SkeletonLoader className="h-8 w-48" />
        <SkeletonLoader className="h-64 w-full" />
      </div>
    );
  }

  if (error || !event) {
    return (
      <ErrorState
        title="Event Not Found"
        message={`Security event ${eventId} could not be loaded.`}
        onRetry={() => navigate('/events')}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <PremiumButton
            size="sm"
            variant="ghost"
            leftIcon={<ArrowLeft className="w-4 h-4" />}
            onClick={() => navigate('/events')}
          >
            Back to Events
          </PremiumButton>
          <div className="h-4 w-px bg-white/[0.1]" />
          <div>
            <h2 className="text-base font-bold text-white">{event.signature_name}</h2>
            <div className="text-[11px] text-neutral-400 font-mono">Event ID: {event.id}</div>
          </div>
        </div>
        <SeverityBadge severity={event.severity} />
      </div>

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Core Attributes */}
        <PremiumCard className="lg:col-span-1">
          <PremiumCardHeader>
            <div className="flex items-center gap-2">
              <Radio className="w-4 h-4 text-indigo-400" />
              <h3 className="text-xs font-semibold tracking-wider uppercase text-neutral-200">
                Network Telemetry
              </h3>
            </div>
          </PremiumCardHeader>
          <PremiumCardBody className="space-y-3.5 text-xs">
            <div>
              <span className="text-neutral-500 block text-[11px]">Timestamp</span>
              <span className="font-mono text-neutral-200">
                {new Date(event.timestamp).toUTCString()}
              </span>
            </div>
            <div>
              <span className="text-neutral-500 block text-[11px]">Event Type</span>
              <span className="font-mono text-indigo-400 font-medium">{event.event_type}</span>
            </div>
            <div>
              <span className="text-neutral-500 block text-[11px]">Source IP</span>
              <span className="font-mono text-neutral-200">{event.source_ip}</span>
            </div>
            <div>
              <span className="text-neutral-500 block text-[11px]">Destination IP & Port</span>
              <span className="font-mono text-neutral-200">
                {event.destination_ip}:{event.port || 'N/A'}
              </span>
            </div>
            <div>
              <span className="text-neutral-500 block text-[11px]">Protocol</span>
              <span className="font-mono uppercase text-neutral-300">{event.protocol}</span>
            </div>
            {event.mitre_technique_id && (
              <div>
                <span className="text-neutral-500 block text-[11px]">MITRE ATT&CK</span>
                <span className="font-mono text-emerald-400 font-semibold">
                  {event.mitre_technique_id}
                </span>
              </div>
            )}
            <div>
              <span className="text-neutral-500 block text-[11px]">Environment Tag</span>
              <span className="text-[11px] text-amber-400 font-medium">Simulated Synthetic</span>
            </div>
          </PremiumCardBody>
        </PremiumCard>

        {/* Payload JSON Viewer */}
        <PremiumCard className="lg:col-span-2">
          <PremiumCardHeader>
            <div className="flex items-center gap-2">
              <Code className="w-4 h-4 text-indigo-400" />
              <h3 className="text-xs font-semibold tracking-wider uppercase text-neutral-200">
                Raw Forensic Payload (JSON)
              </h3>
            </div>
          </PremiumCardHeader>
          <PremiumCardBody>
            <pre className="p-4 rounded-xl bg-[#090B10] border border-white/[0.06] text-xs font-mono text-emerald-300 overflow-x-auto max-h-[400px]">
              {JSON.stringify(event.payload_json, null, 2)}
            </pre>
          </PremiumCardBody>
        </PremiumCard>
      </div>
    </div>
  );
};

