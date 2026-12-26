'use client';
import { useState, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { voteAPI } from '../../../lib/api';
import FaceCapture from '../../../components/FaceCapture';
import { ShieldCheck, AlertCircle, ArrowRight, ArrowLeft } from 'lucide-react';

export default function FaceVerifyPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const electionId = searchParams.get('election_id');

  const [faceData, setFaceData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [requiresOtp, setRequiresOtp] = useState(false);
  const [remainingAttempts, setRemainingAttempts] = useState(null);
  const [maxAttempts, setMaxAttempts] = useState(null);

  useEffect(() => {
    if (!electionId) return;
    if (typeof window !== 'undefined') {
      const token2Fa = sessionStorage.getItem(`vote_2fa_token_${electionId}`);
      if (!token2Fa) {
        setRequiresOtp(true);
        setError('Please complete OTP verification first before facial verification.');
      }
    }
  }, [electionId]);

  const handleVerifyFace = async () => {
    if (!electionId) {
      setError('Missing election reference. Please start from your Student Dashboard.');
      return;
    }

    if (!faceData || !Array.isArray(faceData.descriptor) || faceData.descriptor.length !== 128) {
      setError('Please capture a clear photo with exactly one face detected first.');
      return;
    }

    const token2Fa = typeof window !== 'undefined' ? sessionStorage.getItem(`vote_2fa_token_${electionId}`) : null;
    if (!token2Fa) {
      setRequiresOtp(true);
      setError('Your OTP verification session is missing or expired. Please verify OTP again.');
      return;
    }

    setError(null);
    setRequiresOtp(false);
    setLoading(true);

    try {
      await voteAPI.verifyFace(electionId, faceData.descriptor, token2Fa);
      router.push(`/student/vote?election_id=${encodeURIComponent(electionId)}`);
    } catch (err) {
      const data = err.response?.data || {};
      if (typeof data.remaining_attempts === 'number') setRemainingAttempts(data.remaining_attempts);
      if (typeof data.max_attempts === 'number') setMaxAttempts(data.max_attempts);

      if (data.locked) {
        router.replace(`/student/vote-locked/face-failed?election_id=${encodeURIComponent(electionId)}`);
        return;
      }

      if (data.requires_2fa) {
        setRequiresOtp(true);
      }

      setError(data.message || 'Face verification failed. Please check your connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  if (!electionId) {
    return (
      <div className="max-w-md mx-auto p-6 bg-white border border-slate-200 rounded-2xl text-center space-y-4">
        <AlertCircle className="w-10 h-10 text-red-600 mx-auto" />
        <h1 className="text-xl font-extrabold text-slate-900">Missing Election Reference</h1>
        <p className="text-xs text-slate-500">Please start voting verification from your Student Dashboard.</p>
        <button
          type="button"
          onClick={() => router.push('/student/dashboard')}
          className="inline-flex items-center space-x-2 px-5 py-2.5 bg-[#00450d] text-white text-xs font-bold rounded-lg"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Dashboard</span>
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto space-y-6 p-4">
      <div className="text-center space-y-2">
        <div className="w-12 h-12 rounded-2xl bg-[#e8f5e9] text-[#00450d] flex items-center justify-center mx-auto mb-2 font-bold">
          <ShieldCheck className="w-6 h-6" />
        </div>
        <h1 className="text-2xl font-extrabold text-slate-900">Step 2: Facial Biometric Verification</h1>
        <p className="text-xs text-slate-500">
          Capture your face to match against your registered biometric profile.
          {maxAttempts !== null ? ` Maximum ${maxAttempts} attempt(s) allowed.` : ''}
        </p>
      </div>

      {error && (
        <div className="bg-red-50 text-red-700 p-3 rounded-xl border border-red-200 text-xs flex flex-col space-y-2">
          <div className="flex items-start space-x-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
          {remainingAttempts !== null && remainingAttempts > 0 && (
            <span className="font-bold text-amber-800">{remainingAttempts} attempt(s) remaining.</span>
          )}
          {requiresOtp && (
            <button
              type="button"
              onClick={() => router.push(`/student/verify-otp?election_id=${encodeURIComponent(electionId)}`)}
              className="self-start text-[#00450d] font-bold underline"
            >
              Go to OTP Verification
            </button>
          )}
        </div>
      )}

      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
        <FaceCapture onCapture={(data) => { setFaceData(data); if (data) setError(null); }} label="Verify Face Biometrics" />

        <button
          type="button"
          onClick={handleVerifyFace}
          disabled={loading || !faceData?.descriptor}
          className={`w-full font-semibold text-xs py-2.5 rounded-lg shadow-sm transition-all flex items-center justify-center space-x-2 ${
            faceData?.descriptor && !loading
              ? 'bg-[#00450d] hover:bg-[#006017] text-white'
              : 'bg-slate-200 text-slate-400 cursor-not-allowed'
          }`}
        >
          <span>{loading ? 'Comparing Facial Biometrics...' : 'Confirm & Proceed to Vote'}</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
