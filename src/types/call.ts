export type CallType = 'audio' | 'video';
export type CallStatus = 'ringing' | 'accepted' | 'rejected' | 'ended' | 'missed';

export interface CallData {
  id: string;
  caller_id: string;
  callee_id: string;
  conversation_id: string | null;
  type: CallType;
  status: CallStatus;
  offer: string | null;
  answer: string | null;
  caller_candidates: string[];
  callee_candidates: string[];
  created_at: number;
  ended_at: number | null;
}

export interface IncomingCallData {
  id: string;
  caller_id: string;
  caller_display_name: string;
  caller_username: string;
  caller_avatar_url: string | null;
  type: CallType;
  offer: string;
  created_at: number;
  conversation_id: string | null;
}