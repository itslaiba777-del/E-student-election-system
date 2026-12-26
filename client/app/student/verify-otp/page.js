'use client';
import { useState, useEffect, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { voteAPI } from '../../../lib/api';
import { Lock, Timer, AlertTriangle, RefreshCw, ShieldCheck, ArrowLeft, Info } from 'lucide-react';

export default function VerifyOtpPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const electionId = searchParams.get('election_id');

  // 6 Digit OTP array
  const [digits, setDigits] = useState(['', '', '', '', '', '']);
  const inputRefs = useRef([]);
  const didInitRef = useRef(false);

  // Server-synced Timer, Expiry, Resend Cooldown & Attempt State
  const [timeLeft, setTimeLeft] = useState(0);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [isExpired, setIsExpired] = useState(false);
  const [hasRequested, setHasRequested] = useState(false);

  const [maxAttempts, setMaxAttempts] = useState(3);
  const [remainingAttempts, setRemainingAttempts] = useState(3);
  const [attemptsUsed, setAttemptsUsed] = useState(0);

  const [loading, setLoading] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [infoMessage, setInfoMessage] = useState(null);
  const [error, setError] = useState(null);
  const [shake, setShake] = useState(false);

  const syncServerOtpMeta = (data = {}) => {
    if (typeof data.expires_in_seconds === 'number') {
      const secs = Math.max(0, data.expires_in_seconds);
      setTimeLeft(secs);
      setIsExpired(secs <= 0);
    }
    if (typeof data.resend_available_in === 'number') {
      setResendCooldown(Math.max(0, data.resend_available_in));
    } else if (typeof data.retry_after_seconds === 'number') {
      setResendCooldown(Math.max(0, data.retry_after_seconds));
    }
    if (typeof data.max_attempts === 'number') {
      setMaxAttempts(data.max_attempts);
    }
    if (typeof data.attempts_used === 'number') {
      setAttemptsUsed(data.attempts_used);
    }
    if (typeof data.remaining_attempts === 'number') {
      setRemainingAttempts(Math.max(0, data.remaining_attempts));
    }
  };

  const requestVoteOtp = async (forceResend = false) => {
    if (!electionId) return;
    setRequesting(true);
    setError(null);

    try {
      const res = await voteAPI.requestOTP(electionId, forceResend ? { force_resend: true } : {});
      const data = res.data || {};
      setHasRequested(true);
      syncServerOtpMeta(data);
      setInfoMessage(data.message || 'Verification OTP sent to your registered email.');
      if (forceResend) {
        setDigits(['', '', '', '', '', '']);
        inputRefs.current[0]?.focus();
      }
    } catch (err) {
      const data = err.response?.data || {};
      if (data.locked) {
        router.replace(`/student/vote-locked/otp-failed?election_id=${encodeURIComponent(electionId)}`);
        return;
      }
      if (err.response?.status === 429) {
        setHasRequested(true);
        syncServerOtpMeta(data);
        setError(data.message || 'Please wait before requesting a new verification code.');
        return;
      }
      setError(data.message || 'Failed to send verification OTP. Please try again.');
    } finally {
      setRequesting(false);
    }
  };

  // Auto-request OTP once on load (backend reuses active unexpired OTP on page refresh)
  useEffect(() => {
    if (!electionId || didInitRef.current) return;
    didInitRef.current = true;
    requestVoteOtp(false);
  }, [electionId]);

  // Combined 1-second timer tick for OTP expiry and resend cooldown
  useEffect(() => {
    if (timeLeft <= 0 && resendCooldown <= 0) return;

    const timer = setInterval(() => {
      setTimeLeft((prev) => {
        const next = Math.max(0, prev - 1);
        if (next === 0 && hasRequested) setIsExpired(true);
        return next;
      });
      setResendCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);

    return () => clearInterval(timer);
  }, [timeLeft > 0, resendCooldown > 0, hasRequested]);

  const formatTime = (seconds) => {
    const safe = Math.max(0, seconds);
    const mins = Math.floor(safe / 60);
    const secs = safe % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const handleChange = (index, value) => {
    if (isExpired) return;
    const cleanValue = value.replace(/\D/g, '');
    if (!cleanValue && value !== '') return;

    const newDigits = [...digits];
    newDigits[index] = cleanValue.slice(-1);
    setDigits(newDigits);

    if (cleanValue && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleKeyDown = (index, e) => {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
    }
  };

  const handlePaste = (e) => {
    e.preventDefault();
    if (isExpired) return;

    const pastedData = e.clipboardData.getData('text').replace(/\D/g, '');
    if (pastedData.length > 0) {
      const newDigits = [...digits];
      for (let i = 0; i < 6; i++) {
        newDigits[i] = pastedData[i] || '';
      }
      setDigits(newDigits);
      const nextFocus = Math.min(pastedData.length, 5);
      inputRefs.current[nextFocus]?.focus();
    }
  };

  const handleResendCode = async () => {
    if (resendCooldown > 0 || requesting) return;
    await requestVoteOtp(true);
  };

  const handleVerify = async (e) => {
    e.preventDefault();
    if (!electionId || isExpired || loading) return;

    const fullCode = digits.join('');
    if (!/^\d{6}$/.test(fullCode)) {
      setError('Please enter the complete 6-digit OTP code.');
      triggerShake();
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await voteAPI.verifyOTP(electionId, fullCode);
      if (res.data?.verification_token && typeof window !== 'undefined') {
        sessionStorage.setItem(`vote_2fa_token_${electionId}`, res.data.verification_token);
      }

      router.push(`/student/face-verify?election_id=${encodeURIComponent(electionId)}`);
    } catch (err) {
      setLoading(false);
      const data = err.response?.data || {};
      syncServerOtpMeta(data);
      triggerShake();

      if (data.locked) {
        router.replace(`/student/vote-locked/otp-failed?election_id=${encodeURIComponent(electionId)}`);
        return;
      }

      if (data.expired) {
        setIsExpired(true);
        setTimeLeft(0);
      }

      setError(data.message || 'Incorrect verification code. Please check your email and try again.');
      setDigits(['', '', '', '', '', '']);
      inputRefs.current[0]?.focus();
    }
  };

  const triggerShake = () => {
    setShake(true);
    setTimeout(() => setShake(false), 500);
  };

  if (!electionId) {
    return (
      <div className="bg-[#faf9f5] min-h-[calc(100vh-4rem)] text-[#1b1c1a] font-sans flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white border border-[#c0c9bb] rounded-2xl p-6 text-center space-y-4">
          <AlertTriangle className="w-10 h-10 text-[#ba1a1a] mx-auto" />
          <h2 className="text-xl font-extrabold">Missing Election Reference</h2>
          <p className="text-xs text-[#41493e]">
            Please start voting verification from your Student Dashboard.
          </p>
          <button
            type="button"
            onClick={() => router.push('/student/dashboard')}
            className="inline-flex items-center space-x-2 px-5 py-2.5 bg-[#00450d] text-white text-xs font-bold rounded-lg"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Dashboard</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-[#faf9f5] min-h-[calc(100vh-4rem)] text-[#1b1c1a] font-sans flex flex-col justify-between">
      <header className="w-full px-6 h-16 flex items-center justify-center border-b border-[#c0c9bb] bg-white">
        <h1 className="text-xl font-extrabold text-[#00450d] tracking-tight">Campus Vote</h1>
      </header>

      <main className="flex-grow flex items-center justify-center p-6 relative">
        <div
          className={`w-full max-w-md bg-white border border-[#c0c9bb] rounded-2xl p-6 sm:p-8 shadow-[0px_4px_12px_rgba(27,94,32,0.05)] transition-all duration-300 ${
            shake ? 'animate-bounce border-[#ba1a1a]' : ''
          }`}
        >
          <div className="flex flex-col items-center text-center space-y-4">
            <div className="w-16 h-16 bg-[#a0f399] text-[#005312] rounded-full flex items-center justify-center shadow-sm">
              <Lock className="w-8 h-8" />
            </div>

            <div>
              <h2 className="text-2xl font-extrabold text-[#1b1c1a]">Two-Factor Verification</h2>
              <p className="text-xs text-[#41493e] mt-1 leading-relaxed">
                Enter the 6-digit verification code sent to your registered student email address.
              </p>
            </div>

            {infoMessage && !error && !isExpired && (
              <div className="bg-[#e8f5e9] text-[#005312] p-3 rounded-lg border border-[#a0f399] text-xs w-full flex items-start space-x-2 text-left">
                <Info className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{infoMessage}</span>
              </div>
            )}

            {isExpired ? (
              <div className="bg-[#ffdad6] text-[#93000a] p-3 rounded-lg border border-[#ba1a1a]/20 text-xs w-full">
                OTP code expired. Please request a new verification code below.
              </div>
            ) : error ? (
              <div className="bg-[#ffdad6] text-[#93000a] p-3 rounded-lg border border-[#ba1a1a]/20 text-xs w-full">
                {error}
              </div>
            ) : null}

            <form onSubmit={handleVerify} className="w-full space-y-6">
              <div className="flex gap-2 justify-center py-2" onPaste={handlePaste}>
                {digits.map((digit, idx) => (
                  <input
                    key={idx}
                    ref={(el) => (inputRefs.current[idx] = el)}
                    type="text"
                    inputMode="numeric"
                    autoComplete={idx === 0 ? 'one-time-code' : 'off'}
                    aria-label={`OTP digit ${idx + 1}`}
                    maxLength={1}
                    disabled={isExpired || requesting}
                    value={digit}
                    onChange={(e) => handleChange(idx, e.target.value)}
                    onKeyDown={(e) => handleKeyDown(idx, e)}
                    className={`w-11 h-14 text-center text-xl font-bold bg-[#faf9f5] border rounded-lg focus:outline-none transition-all ${
                      isExpired || requesting
                        ? 'border-[#c0c9bb] bg-[#dbdad6]/50 cursor-not-allowed text-[#717a6d]'
                        : 'border-[#717a6d] focus:ring-2 focus:ring-[#00450d] focus:border-[#00450d] text-[#1b1c1a]'
                    }`}
                  />
                ))}
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs font-semibold">
                  {attemptsUsed > 0 ? (
                    <div className="flex items-center text-[#b45309]">
                      <AlertTriangle className="w-4 h-4 mr-1 shrink-0" />
                      <span>
                        {remainingAttempts} of {maxAttempts} attempt(s) remaining
                      </span>
                    </div>
                  ) : (
                    <div className="flex items-center text-[#717a6d]">
                      <ShieldCheck className="w-4 h-4 mr-1 text-[#1b6d24]" />
                      <span>Single-use OTP</span>
                    </div>
                  )}

                  <div className={`flex items-center ${isExpired ? 'text-[#ba1a1a]' : 'text-[#41493e]'}`}>
                    <Timer className="w-4 h-4 mr-1 shrink-0" />
                    <span>
                      {requesting && !hasRequested
                        ? 'Sending...'
                        : isExpired
                        ? 'Expired'
                        : hasRequested
                        ? formatTime(timeLeft)
                        : '--:--'}
                    </span>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isExpired || loading || requesting || !hasRequested}
                  className="w-full h-11 bg-[#00450d] hover:bg-[#006017] text-white font-bold text-xs rounded-lg transition-all active:scale-[0.98] shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {loading ? 'Verifying Code...' : 'Verify Identity'}
                </button>

                <div className="pt-2">
                  <button
                    type="button"
                    onClick={handleResendCode}
                    disabled={resendCooldown > 0 || requesting}
                    className={`text-xs font-bold transition-colors inline-flex items-center space-x-1 ${
                      resendCooldown === 0 && !requesting
                        ? 'text-[#00450d] hover:underline cursor-pointer'
                        : 'text-[#717a6d] opacity-60 cursor-not-allowed'
                    }`}
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${requesting ? 'animate-spin' : ''}`} />
                    <span>
                      {requesting
                        ? 'Sending Code...'
                        : resendCooldown > 0
                        ? `Resend Code (${formatTime(resendCooldown)})`
                        : 'Resend Verification Code'}
                    </span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      </main>

      <footer className="w-full p-4 text-center text-[#717a6d] text-xs">
        © 2026 University Student Identity Services. Secure Election Protocol Enabled.
      </footer>
    </div>
  );
}
