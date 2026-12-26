'use client';
import { useState, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import StudentSidebar from '../../../components/StudentSidebar';
import CandidateCard from '../../../components/CandidateCard';
import ConfirmationModal from '../../../components/ConfirmationModal';
import { electionAPI, voteAPI } from '../../../lib/api';
import { CheckCircle2, Lock, ArrowRight, AlertCircle, ArrowLeft } from 'lucide-react';

export default function StudentBallotPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const electionId = searchParams.get('election_id');

  const [election, setElection] = useState(null);
  const [candidates, setCandidates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [selectedCandidateId, setSelectedCandidateId] = useState(null);
  const [isConfirmModalOpen, setIsConfirmModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!electionId) {
      setLoading(false);
      return;
    }
    fetchBallotData();
  }, [electionId]);

  const fetchBallotData = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await electionAPI.getById(electionId);
      if (res.data?.election) {
        setElection(res.data.election);
      }
      setCandidates(res.data?.candidates || []);
    } catch (err) {
      setError(err.response?.data?.message || 'Unable to load election ballot.');
    } finally {
      setLoading(false);
    }
  };

  const handleSelectCandidate = (candidateId) => {
    setSelectedCandidateId(candidateId);
  };

  const handleOpenConfirmModal = () => {
    if (!selectedCandidateId) return;
    setIsConfirmModalOpen(true);
  };

  const handleConfirmVoteSubmit = async () => {
    if (!electionId || !selectedCandidateId) return;
    setSubmitting(true);
    setError(null);

    try {
      const token2Fa = typeof window !== 'undefined' ? sessionStorage.getItem(`vote_2fa_token_${electionId}`) : null;
      if (!token2Fa) {
        setError('Your 2FA verification session is missing. Please complete OTP & Face verification first.');
        setIsConfirmModalOpen(false);
        setSubmitting(false);
        return;
      }

      const payload = {
        election_id: electionId,
        candidate_id: selectedCandidateId,
        verification_token: token2Fa,
      };

      const res = await voteAPI.castVote(payload);
      if (typeof window !== 'undefined') {
        sessionStorage.removeItem(`vote_2fa_token_${electionId}`);
      }

      const receiptId = res.data?.receipt_id || '';
      const title = res.data?.election_title || election?.title || 'Student Election';
      router.push(
        `/student/vote/success?receipt_id=${encodeURIComponent(receiptId)}&election_title=${encodeURIComponent(title)}`
      );
    } catch (err) {
      const errMsg = err.response?.data?.message || 'Vote submission failed. Please try again.';
      setError(errMsg);
    } finally {
      setSubmitting(false);
      setIsConfirmModalOpen(false);
    }
  };

  const selectedCandidateObj = candidates.find((c) => c.id === selectedCandidateId);
  const selectedNameDisplay = selectedCandidateObj?.full_name || 'Selected Candidate';

  if (!electionId) {
    return (
      <div className="bg-[#faf9f5] min-h-screen text-[#1b1c1a] font-sans flex flex-col md:flex-row">
        <StudentSidebar />
        <main className="flex-1 p-6 md:p-10 flex items-center justify-center">
          <div className="max-w-md w-full bg-white border border-[#c0c9bb] rounded-2xl p-6 text-center space-y-4">
            <AlertCircle className="w-10 h-10 text-[#ba1a1a] mx-auto" />
            <h1 className="text-xl font-extrabold">Missing Election Reference</h1>
            <p className="text-xs text-[#41493e]">Please open the ballot from your Student Dashboard.</p>
            <button
              type="button"
              onClick={() => router.push('/student/dashboard')}
              className="inline-flex items-center space-x-2 px-5 py-2.5 bg-[#00450d] text-white text-xs font-bold rounded-lg"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to Dashboard</span>
            </button>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="bg-[#faf9f5] min-h-screen text-[#1b1c1a] font-sans flex flex-col md:flex-row">
      <StudentSidebar />

      <main className="flex-1 p-4 md:p-8 max-w-4xl space-y-6 pb-36 md:pb-12">
        <div className="space-y-3 bg-white p-5 rounded-2xl border border-[#c0c9bb] shadow-2xs">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <h1 className="text-xl md:text-2xl font-extrabold text-[#1b1c1a]">
              {election?.title || 'Election Ballot'}
            </h1>
            <span className="text-xs font-bold text-[#00450d] bg-[#a0f399] px-3 py-1 rounded-full uppercase tracking-wider">
              Step 3 of 4: Ballot Selection
            </span>
          </div>

          <div className="w-full h-2 bg-[#e9e8e4] rounded-full overflow-hidden flex">
            <div className="w-1/4 h-full bg-[#1b6d24]" title="1. OTP Verified" />
            <div className="w-1/4 h-full bg-[#1b6d24]" title="2. Face Verified" />
            <div className="w-1/4 h-full bg-[#00450d]" title="3. Ballot Selection (Current)" />
            <div className="w-1/4 h-full bg-[#e9e8e4]" title="4. Confirmation Receipt" />
          </div>

          <p className="text-xs text-[#41493e] leading-relaxed">
            Select your preferred approved candidate for{' '}
            <span className="font-bold text-[#1b1c1a]">{election?.position_title || 'this election'}</span>.
          </p>
        </div>

        {error && (
          <div className="bg-[#ffdad6] border border-[#ba1a1a]/30 text-[#93000a] p-4 rounded-xl text-xs flex items-start space-x-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div className="space-y-4">
          <h2 className="text-sm font-bold text-[#717a6d] uppercase tracking-wider">
            Official Approved Candidates
          </h2>

          {loading ? (
            <div className="p-8 text-center bg-white rounded-2xl border border-[#c0c9bb] text-xs text-[#717a6d]">
              Loading approved candidates...
            </div>
          ) : candidates.length === 0 ? (
            <div className="p-8 text-center bg-white rounded-2xl border border-[#c0c9bb] text-xs text-[#717a6d]">
              No approved candidates are listed for this election yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {candidates.map((cand) => (
                <CandidateCard
                  key={cand.id}
                  candidate={cand}
                  isSelected={selectedCandidateId === cand.id}
                  onSelect={handleSelectCandidate}
                />
              ))}
            </div>
          )}
        </div>

        <div className="text-center pt-4 border-t border-[#c0c9bb]/40">
          <p className="text-xs text-[#717a6d] flex items-center justify-center space-x-1.5 font-medium">
            <Lock className="w-3.5 h-3.5 text-[#00450d]" />
            <span>Your vote is stored anonymously without linking your identity to your choice.</span>
          </p>
        </div>

        <div className="fixed bottom-0 left-0 right-0 p-4 bg-white border-t border-[#c0c9bb] shadow-[0px_-8px_24px_rgba(27,94,32,0.08)] z-40 md:relative md:border-0 md:bg-transparent md:p-0 md:shadow-none">
          <div className="max-w-4xl mx-auto flex flex-col md:flex-row items-center justify-between gap-3">
            <div className="text-xs text-[#41493e] hidden md:block">
              {selectedCandidateId ? (
                <span className="font-bold text-[#00450d] flex items-center space-x-1.5">
                  <CheckCircle2 className="w-4 h-4 text-[#00450d]" />
                  <span>Selection: {selectedNameDisplay}</span>
                </span>
              ) : (
                <span>Select an approved candidate to enable vote submission.</span>
              )}
            </div>

            <button
              onClick={handleOpenConfirmModal}
              disabled={!selectedCandidateId || submitting}
              className={`w-full md:w-auto px-8 h-12 rounded-xl font-bold text-xs shadow-md transition-all flex items-center justify-center space-x-2 ${
                selectedCandidateId && !submitting
                  ? 'bg-[#00450d] hover:bg-[#006017] text-white active:scale-95'
                  : 'bg-[#e9e8e4] text-[#717a6d] cursor-not-allowed opacity-60'
              }`}
            >
              <span>Cast Vote</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </main>

      <ConfirmationModal
        isOpen={isConfirmModalOpen}
        iconType="question"
        heading="Confirm Ballot Submission"
        description={`You are about to cast your anonymous vote for "${selectedNameDisplay}". This action is final and cannot be changed.`}
        confirmLabel={submitting ? 'Submitting...' : 'Submit Vote'}
        confirmButtonStyle="primary"
        onConfirm={handleConfirmVoteSubmit}
        onCancel={() => setIsConfirmModalOpen(false)}
      />
    </div>
  );
}
