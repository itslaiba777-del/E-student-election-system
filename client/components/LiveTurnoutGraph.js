'use client';
import { useState, useEffect, useCallback, useRef } from 'react';
import {
  Activity,
  Clock,
  CheckCircle2,
  Users,
  Vote,
  RefreshCw,
  AlertCircle,
} from 'lucide-react';
import { electionAPI } from '../lib/api';

const formatCountdown = (ms) => {
  if (!Number.isFinite(ms) || ms <= 0) return '00:00:00';
  const totalSec = Math.floor(ms / 1000);
  const days = Math.floor(totalSec / 86400);
  const hrs = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const hh = String(hrs).padStart(2, '0');
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  return days > 0 ? `${days}d ${hh}:${mm}:${ss}` : `${hh}:${mm}:${ss}`;
};

export default function LiveTurnoutGraph() {
  const [data, setData] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [hoveredIdx, setHoveredIdx] = useState(null);
  const [nowMs, setNowMs] = useState(Date.now());
  const [lastUpdated, setLastUpdated] = useState(null);
  const mountedRef = useRef(true);

  const fetchTurnout = useCallback(async (electionIdOverride, isManual = false) => {
    if (isManual) setRefreshing(true);
    try {
      const targetId = electionIdOverride !== undefined ? electionIdOverride : selectedId;
      const res = await electionAPI.getLiveTurnout(targetId);
      if (!mountedRef.current) return;
      setData(res.data);
      setError('');
      setLastUpdated(new Date());
    } catch (err) {
      if (!mountedRef.current) return;
      if (err.response?.status === 404 && electionIdOverride) {
        setSelectedId(null);
      } else {
        setError(err.response?.data?.message || 'Unable to load live polling turnout.');
      }
    } finally {
      if (mountedRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [selectedId]);

  useEffect(() => {
    mountedRef.current = true;
    fetchTurnout(selectedId, false);
    return () => {
      mountedRef.current = false;
    };
  }, [selectedId, fetchTurnout]);

  // Adaptive auto-polling: every 5s when LIVE, every 10s when upcoming (auto-switches on start!), every 30s when closed
  useEffect(() => {
    const status = data?.polling_status;
    const intervalMs =
      status === 'active' ? 5000 : status === 'upcoming' ? 10000 : 30000;

    const id = setInterval(() => {
      fetchTurnout(selectedId, false);
    }, intervalMs);

    return () => clearInterval(id);
  }, [data?.polling_status, selectedId, fetchTurnout]);

  // Trigger immediate status transition refresh when countdown hits 0
  const prevCountdownRef = useRef(null);
  useEffect(() => {
    const status = data?.polling_status;
    const target =
      status === 'upcoming'
        ? (data?.selected_election?.voting_start ? new Date(data.selected_election.voting_start).getTime() : null)
        : status === 'active'
        ? (data?.selected_election?.voting_end ? new Date(data.selected_election.voting_end).getTime() : null)
        : null;
    if (target) {
      const rem = target - nowMs;
      if (prevCountdownRef.current !== null && prevCountdownRef.current > 0 && rem <= 0) {
        fetchTurnout(selectedId, false);
      }
      prevCountdownRef.current = rem;
    } else {
      prevCountdownRef.current = null;
    }
  }, [nowMs, data?.polling_status, data?.selected_election?.voting_start, data?.selected_election?.voting_end, selectedId, fetchTurnout]);

  // Live 1-second clock tick for countdown & auto-status trigger
  useEffect(() => {
    const tick = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(tick);
  }, []);

  const status = data?.polling_status || 'none';
  const isLive = status === 'active';
  const isUpcoming = status === 'upcoming';
  const isClosed = status === 'closed';
  const hasElection = Boolean(data?.has_election);
  const isStandby = !hasElection || isUpcoming;

  const selectedElec = data?.selected_election || null;
  const elections = data?.elections || [];
  const percent = Number(data?.turnout_percent || 0);
  const votesCast = Number(data?.total_votes_cast || 0);
  const remaining = Number(data?.remaining_voters || 0);
  const eligible = Number(data?.total_eligible_voters || 0);
  const timeline = Array.isArray(data?.timeline) ? data.timeline : [];

  const startMs = selectedElec?.voting_start ? new Date(selectedElec.voting_start).getTime() : null;
  const endMs = selectedElec?.voting_end ? new Date(selectedElec.voting_end).getTime() : null;
  const countdownTarget = isUpcoming ? startMs : isLive ? endMs : null;
  const countdownMs = countdownTarget ? countdownTarget - nowMs : 0;

  // Radial gauge geometry
  const radius = 58;
  const circumference = 2 * Math.PI * radius;
  const clampedPct = Math.max(0, Math.min(100, percent));
  const strokeDashoffset = circumference - (clampedPct / 100) * circumference;

  // SVG line chart geometry
  const chartW = 560;
  const chartH = 200;
  const padL = 42;
  const padR = 16;
  const padT = 18;
  const padB = 34;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;

  const points = timeline.map((pt, idx) => {
    const x = timeline.length > 1 ? padL + (idx / (timeline.length - 1)) * plotW : padL + plotW / 2;
    const y = padT + plotH - (Math.max(0, Math.min(100, Number(pt.percent || 0))) / 100) * plotH;
    return { ...pt, x, y };
  });

  const linePath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');
  const areaPath = points.length
    ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${points[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
    : '';

  const hoveredPoint = hoveredIdx !== null && points[hoveredIdx] ? points[hoveredIdx] : null;

  return (
    <section className="bg-white border border-[#c0c9bb] rounded-3xl p-6 shadow-sm space-y-6">
      {/* Header Row */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-[#c0c9bb]/70 pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 className="text-base md:text-lg font-extrabold text-[#1b1c1a] flex items-center gap-2">
              <Activity className="w-5 h-5 text-[#00450d]" />
              <span>Live Voter Turnout Graph</span>
            </h3>

            {isLive && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#a0f399] text-[#00450d] text-[10px] font-black uppercase tracking-wider">
                <span className="w-2 h-2 rounded-full bg-[#00450d] animate-ping" />
                Live Polling
              </span>
            )}
            {isUpcoming && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#fff3cd] text-[#7c5300] text-[10px] font-black uppercase tracking-wider">
                <Clock className="w-3 h-3" />
                Waiting for Polling
              </span>
            )}
            {isClosed && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#e9e8e4] text-[#41493e] text-[10px] font-black uppercase tracking-wider">
                <CheckCircle2 className="w-3 h-3" />
                Polling Closed (Final)
              </span>
            )}
            {status === 'none' && !loading && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#f4f4f0] text-[#717a6d] text-[10px] font-black uppercase tracking-wider">
                No Election Scheduled
              </span>
            )}
          </div>

          <p className="text-xs text-[#717a6d]">
            {hasElection && selectedElec
              ? `${selectedElec.title} • ${selectedElec.position_title || 'General Seat'}${
                  countdownTarget && countdownMs > 0
                    ? isUpcoming
                      ? ` • Polling starts in ${formatCountdown(countdownMs)}`
                      : ` • Ends in ${formatCountdown(countdownMs)}`
                    : ''
                }`
              : 'This graph becomes active once polling starts for an election.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {elections.length > 1 && (
            <select
              value={selectedId || selectedElec?.id || ''}
              onChange={(e) => {
                const nextId = Number(e.target.value);
                setSelectedId(nextId);
                setHoveredIdx(null);
              }}
              className="px-3 py-2 bg-[#faf9f5] border border-[#c0c9bb] rounded-xl text-xs font-bold text-[#1b1c1a] outline-none focus:ring-2 focus:ring-[#00450d]"
            >
              {elections.map((el) => (
                <option key={el.id} value={el.id}>
                  {el.title} ({String(el.status || '').toUpperCase()})
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => fetchTurnout(selectedId, true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#f4f4f0] hover:bg-[#e3e2df] border border-[#c0c9bb] rounded-xl text-xs font-bold text-[#1b1c1a] transition-colors disabled:opacity-60"
            title="Refresh turnout data"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-[#ffdad6] text-[#93000a] text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="py-14 text-center text-xs font-semibold text-[#717a6d]">
          Loading live polling turnout...
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          {/* Left: Radial Percentage Gauge & Counts */}
          <div className="lg:col-span-4 bg-[#faf9f5] border border-[#c0c9bb]/80 rounded-2xl p-5 flex flex-col items-center space-y-4">
            <div className="relative w-36 h-36 flex items-center justify-center">
              <svg className="w-36 h-36 -rotate-90" viewBox="0 0 140 140">
                <circle
                  cx="70"
                  cy="70"
                  r={radius}
                  fill="none"
                  stroke="#e3e2df"
                  strokeWidth="12"
                />
                {!isStandby && (
                  <circle
                    cx="70"
                    cy="70"
                    r={radius}
                    fill="none"
                    stroke={isLive ? '#00450d' : '#41493e'}
                    strokeWidth="12"
                    strokeLinecap="round"
                    strokeDasharray={circumference}
                    strokeDashoffset={strokeDashoffset}
                    className="transition-all duration-700 ease-out"
                  />
                )}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                {isStandby ? (
                  <>
                    <span className="text-xl font-black text-[#717a6d] leading-none">—</span>
                    <span className="text-[10px] font-bold text-[#717a6d] uppercase mt-1">
                      Standby
                    </span>
                  </>
                ) : (
                  <>
                    <span className="text-2xl font-black text-[#00450d] leading-none">
                      {clampedPct.toFixed(1)}%
                    </span>
                    <span className="text-[10px] font-bold text-[#717a6d] uppercase mt-1">
                      Votes Cast
                    </span>
                  </>
                )}
              </div>
            </div>

            {/* Linear Progress Bar */}
            <div className="w-full space-y-1.5">
              <div className="flex justify-between text-[11px] font-bold text-[#41493e]">
                <span>Turnout Progress</span>
                <span>{isStandby ? '—' : `${votesCast} / ${eligible}`}</span>
              </div>
              <div className="w-full h-2.5 bg-[#e3e2df] rounded-full overflow-hidden">
                {!isStandby && (
                  <div
                    className={`h-full rounded-full transition-all duration-700 ${
                      isLive ? 'bg-gradient-to-r from-[#00450d] to-[#2e9e44]' : 'bg-[#41493e]'
                    }`}
                    style={{ width: `${clampedPct}%` }}
                  />
                )}
              </div>
            </div>

            {/* Stat Pills */}
            <div className="w-full grid grid-cols-3 gap-2 text-center">
              <div className="bg-white border border-[#c0c9bb] rounded-xl p-2">
                <span className="text-[9px] font-bold text-[#717a6d] uppercase block">Voted</span>
                <span className="text-sm font-black text-[#00450d]">{isStandby ? '—' : votesCast}</span>
              </div>
              <div className="bg-white border border-[#c0c9bb] rounded-xl p-2">
                <span className="text-[9px] font-bold text-[#717a6d] uppercase block">Remaining</span>
                <span className="text-sm font-black text-[#7c5300]">{isStandby ? '—' : remaining}</span>
              </div>
              <div className="bg-white border border-[#c0c9bb] rounded-xl p-2">
                <span className="text-[9px] font-bold text-[#717a6d] uppercase block">Eligible</span>
                <span className="text-sm font-black text-[#1b1c1a]">{isStandby ? '—' : eligible}</span>
              </div>
            </div>
          </div>

          {/* Right: Cumulative Live Area/Line Graph (Empty Grid in Standby) */}
          <div className="lg:col-span-8 bg-[#faf9f5] border border-[#c0c9bb]/80 rounded-2xl p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <span className="text-xs font-extrabold text-[#00450d] flex items-center gap-1.5">
                <Vote className="w-4 h-4" />
                <span>Cumulative Voting Percentage Over Time</span>
              </span>
              {!isStandby && lastUpdated && (
                <span className="text-[10px] font-semibold text-[#717a6d]">
                  {isLive ? 'Auto-updating every 5s • ' : ''}
                  Updated {lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </span>
              )}
              {isStandby && isUpcoming && startMs && (
                <span className="text-[10px] font-bold text-[#7c5300] flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  <span>Starts in {formatCountdown(countdownMs)}</span>
                </span>
              )}
            </div>

            <div className="relative w-full overflow-x-auto">
              <svg
                viewBox={`0 0 ${chartW} ${chartH}`}
                className="w-full h-52 min-w-[360px]"
                onMouseLeave={() => setHoveredIdx(null)}
              >
                <defs>
                  <linearGradient id="liveTurnoutGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={isLive ? '#00450d' : '#41493e'} stopOpacity="0.28" />
                    <stop offset="100%" stopColor={isLive ? '#a0f399' : '#e3e2df'} stopOpacity="0.02" />
                  </linearGradient>
                </defs>

                {/* Vertical Gridlines (Graph Grid) */}
                {[0, 1, 2, 3, 4, 5, 6].map((col) => {
                  const x = padL + (col / 6) * plotW;
                  return (
                    <line
                      key={`v-${col}`}
                      x1={x}
                      x2={x}
                      y1={padT}
                      y2={padT + plotH}
                      stroke="#d8dad5"
                      strokeDasharray={col === 0 ? undefined : '4 4'}
                      strokeWidth="1"
                    />
                  );
                })}

                {/* Horizontal Y-Axis Gridlines */}
                {[0, 25, 50, 75, 100].map((tick) => {
                  const y = padT + plotH - (tick / 100) * plotH;
                  return (
                    <g key={`h-${tick}`}>
                      <line
                        x1={padL}
                        x2={chartW - padR}
                        y1={y}
                        y2={y}
                        stroke="#d8dad5"
                        strokeDasharray={tick === 0 ? undefined : '4 4'}
                        strokeWidth="1"
                      />
                      {!isStandby && (
                        <text
                          x={padL - 8}
                          y={y + 3.5}
                          textAnchor="end"
                          fontSize="10"
                          fontWeight="700"
                          fill="#717a6d"
                        >
                          {tick}%
                        </text>
                      )}
                    </g>
                  );
                })}

                {/* Area Fill, Line, Labels & Interactive Dots (ONLY when Live/Closed) */}
                {!isStandby && areaPath && <path d={areaPath} fill="url(#liveTurnoutGrad)" />}
                {!isStandby && linePath && (
                  <path
                    d={linePath}
                    fill="none"
                    stroke={isLive ? '#00450d' : '#41493e'}
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}

                {!isStandby &&
                  points.map((pt, idx) => {
                    const showLabel = idx === 0 || idx === points.length - 1 || idx % 2 === 0;
                    if (!showLabel) return null;
                    return (
                      <text
                        key={`lbl-${idx}`}
                        x={pt.x}
                        y={chartH - 10}
                        textAnchor="middle"
                        fontSize="9.5"
                        fontWeight="700"
                        fill="#717a6d"
                      >
                        {pt.label}
                      </text>
                    );
                  })}

                {!isStandby &&
                  points.map((pt, idx) => {
                    const isLast = idx === points.length - 1;
                    const isHovered = hoveredIdx === idx;
                    return (
                      <g
                        key={`pt-${idx}`}
                        className="cursor-pointer"
                        onMouseEnter={() => setHoveredIdx(idx)}
                      >
                        <circle cx={pt.x} cy={pt.y} r="10" fill="transparent" />
                        {isLive && isLast && (
                          <circle
                            cx={pt.x}
                            cy={pt.y}
                            r="8"
                            fill="#a0f399"
                            opacity="0.7"
                            className="animate-ping"
                            style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
                          />
                        )}
                        <circle
                          cx={pt.x}
                          cy={pt.y}
                          r={isHovered || isLast ? 5 : 3.5}
                          fill={isLive ? '#00450d' : '#41493e'}
                          stroke="#ffffff"
                          strokeWidth="2"
                        />
                      </g>
                    );
                  })}
              </svg>

              {isStandby && (
                <div className="absolute inset-0 flex items-center justify-center p-4 pointer-events-none">
                  <div className="bg-white/90 border border-[#c0c9bb] rounded-2xl px-5 py-3 shadow-xs text-center max-w-md space-y-1">
                    <p className="text-xs font-extrabold text-[#1b1c1a] leading-relaxed">
                      Once voting begins, this graph will automatically update and move as votes are cast.
                    </p>
                    {isUpcoming && startMs && (
                      <p className="text-[11px] font-semibold text-[#7c5300]">
                        Polling start time: {new Date(startMs).toLocaleString()}
                      </p>
                    )}
                  </div>
                </div>
              )}

              {!isStandby && hoveredPoint && (
                <div
                  className="absolute top-2 right-3 bg-[#1b1c1a] text-white text-[11px] px-3 py-1.5 rounded-xl shadow-md pointer-events-none"
                >
                  <span className="font-black text-[#a0f399]">{Number(hoveredPoint.percent).toFixed(1)}%</span>
                  {' • '}
                  <span>{hoveredPoint.votes} vote{hoveredPoint.votes === 1 ? '' : 's'}</span>
                  {' • '}
                  <span className="text-white/70">{hoveredPoint.label}</span>
                </div>
              )}
            </div>

            <p className="text-[10px] text-[#717a6d] px-1">
              Anonymous aggregate turnout only — individual voter choices are never exposed.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
