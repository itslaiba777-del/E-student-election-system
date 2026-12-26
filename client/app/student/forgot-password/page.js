'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Mail, Lock, ArrowRight, CheckCircle2, ArrowLeft, Vote, AlertCircle, ShieldCheck } from 'lucide-react';
import { authAPI } from '../../../lib/api';

export default function ForgotPasswordPage() {
  const router = useRouter();
  const [step, setStep] = useState('request'); // 'request' | 'reset' | 'done'
  const [email, setEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSendReset = async (e) => {
    e.preventDefault();
    setError('');
    setMessage('');
    setLoading(true);
    try {
      const res = await authAPI.forgotPassword(email.trim());
      setMessage(res.data?.message || 'If an account exists for that email, a 6-digit reset code has been sent.');
      setStep('reset');
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to send password reset code.');
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e) => {
    e.preventDefault();
    setError('');
    if (!/^\d{6}$/.test(otpCode.trim())) {
      setError('Please enter the 6-digit OTP code from your email.');
      return;
    }
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      const res = await authAPI.resetPassword({
        email: email.trim(),
        otp_code: otpCode.trim(),
        new_password: newPassword,
      });
      setMessage(res.data?.message || 'Password reset successful!');
      setStep('done');
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to reset password. Please check your OTP code.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-[#faf9f5] min-h-[calc(100vh-4rem)] text-[#1b1c1a] font-sans flex flex-col items-center justify-center p-6">
      <div className="w-full max-w-md bg-white p-8 rounded-2xl shadow-xl border border-[#c0c9bb] space-y-6">
        <div className="flex items-center space-x-2 text-[#00450d] font-bold text-sm">
          <Vote className="w-5 h-5" />
          <span>Campus Vote Portal</span>
        </div>

        {error && (
          <div className="bg-red-50 border border-red-200 text-red-700 p-3 rounded-xl text-xs flex items-start space-x-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {step === 'done' ? (
          <div className="text-center space-y-4">
            <CheckCircle2 className="w-16 h-16 text-[#1b6d24] mx-auto" />
            <h1 className="text-xl font-bold text-[#1b1c1a]">Password Updated!</h1>
            <p className="text-xs text-[#41493e] leading-relaxed">{message}</p>
            <button
              onClick={() => router.push('/')}
              className="w-full h-11 bg-[#00450d] hover:bg-[#006017] text-white font-bold text-xs rounded-lg transition-all shadow-md flex items-center justify-center space-x-2"
            >
              <span>Back to Login</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        ) : step === 'reset' ? (
          <form onSubmit={handleResetPassword} className="space-y-4">
            <div>
              <h1 className="text-2xl font-extrabold text-[#1b1c1a]">Enter Reset Code</h1>
              <p className="text-xs text-[#717a6d] mt-1">{message}</p>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-bold text-[#1b1c1a]">6-Digit OTP Code</label>
              <div className="relative">
                <ShieldCheck className="w-4 h-4 absolute left-3.5 top-3.5 text-[#717a6d]" />
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  placeholder="123456"
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className="w-full h-11 pl-10 pr-4 bg-[#faf9f5] border border-[#c0c9bb] rounded-lg text-sm font-mono tracking-widest focus:ring-2 focus:ring-[#00450d]"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-bold text-[#1b1c1a]">New Password (min 8 chars)</label>
              <div className="relative">
                <Lock className="w-4 h-4 absolute left-3.5 top-3.5 text-[#717a6d]" />
                <input
                  type="password"
                  minLength={8}
                  required
                  placeholder="Enter new password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full h-11 pl-10 pr-4 bg-[#faf9f5] border border-[#c0c9bb] rounded-lg text-xs focus:ring-2 focus:ring-[#00450d]"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-bold text-[#1b1c1a]">Confirm New Password</label>
              <div className="relative">
                <Lock className="w-4 h-4 absolute left-3.5 top-3.5 text-[#717a6d]" />
                <input
                  type="password"
                  minLength={8}
                  required
                  placeholder="Confirm new password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full h-11 pl-10 pr-4 bg-[#faf9f5] border border-[#c0c9bb] rounded-lg text-xs focus:ring-2 focus:ring-[#00450d]"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full h-11 bg-[#00450d] hover:bg-[#006017] text-white font-bold text-xs rounded-lg transition-all shadow-md flex items-center justify-center space-x-2 disabled:opacity-50"
            >
              <span>{loading ? 'Updating Password...' : 'Reset Password'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => { setStep('request'); setError(''); }}
              className="w-full text-xs font-bold text-[#00450d] hover:underline"
            >
              Change email or resend code
            </button>
          </form>
        ) : (
          <form onSubmit={handleSendReset} className="space-y-4">
            <div>
              <h1 className="text-2xl font-extrabold text-[#1b1c1a]">Reset Password</h1>
              <p className="text-xs text-[#717a6d] mt-1">
                Enter your registered email address to receive a 6-digit password reset code.
              </p>
            </div>

            <div className="space-y-1">
              <label htmlFor="reset-email" className="block text-xs font-bold text-[#1b1c1a]">
                Registered Email Address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 absolute left-3.5 top-3.5 text-[#717a6d]" />
                <input
                  id="reset-email"
                  type="email"
                  required
                  placeholder="student@university.edu"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full h-11 pl-10 pr-4 bg-[#faf9f5] border border-[#c0c9bb] rounded-lg text-xs focus:ring-2 focus:ring-[#00450d] focus:border-[#00450d] transition-all"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full h-11 bg-[#00450d] hover:bg-[#006017] text-white font-bold text-xs rounded-lg transition-all shadow-md flex items-center justify-center space-x-2 disabled:opacity-50"
            >
              <span>{loading ? 'Sending Code...' : 'Send Reset Code'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <div className="pt-2 text-center">
              <Link
                href="/"
                className="text-xs text-[#00450d] font-bold hover:underline inline-flex items-center space-x-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Return to Login</span>
              </Link>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
