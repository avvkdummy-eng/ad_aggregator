import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { 
  LineChart, Line, XAxis, YAxis, CartesianGrid, 
  Tooltip, ResponsiveContainer, AreaChart, Area 
} from 'recharts';
import { MousePointer2, BarChart3, RefreshCw, CheckCircle, Activity } from 'lucide-react';

const API_BASE = "http://localhost:8080";

function App() {
  const [totalClicks, setTotalClicks] = useState(0);
  const [loading, setLoading] = useState(false);
  const [lastFingerprint, setLastFingerprint] = useState("");
  const [history, setHistory] = useState([]);

  // 1. Polling for stats
  useEffect(() => {
    const interval = setInterval(fetchStats, 2000);
    return () => clearInterval(interval);
  }, [totalClicks]);

  const fetchStats = async () => {
    try {
      const res = await axios.get(`${API_BASE}/stats`);
      const newCount = res.data.total_clicks;

      if (newCount !== totalClicks) {
        setTotalClicks(newCount);
        // Add a data point to the chart
        const newPoint = {
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
          clicks: newCount
        };
        setHistory(prev => [...prev.slice(-14), newPoint]); // Keep last 15 points
      }
    } catch (err) {
      console.error("Stats sync error");
    }
  };

  const sendClick = async () => {
    setLoading(true);
    try {
      const res = await axios.post(`${API_BASE}/click`, {
        ad_id: "hero_banner_01",
        user_id: "user_789", 
      });
      setLastFingerprint(res.data.fingerprint);
    } catch (err) {
      console.error("Click failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0f172a] text-slate-200 p-4 md:p-8 font-sans">
      <header className="max-w-6xl mx-auto mb-10 flex justify-between items-center">
        <div className="flex items-center gap-3">
          <div className="bg-blue-600 p-2 rounded-lg">
            <BarChart3 size={28} className="text-white" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">
            AdClick <span className="text-blue-500">Analytics</span>
          </h1>
        </div>
        <div className="flex items-center gap-2 bg-slate-800/50 px-4 py-2 rounded-full border border-slate-700 text-xs">
          <RefreshCw className="animate-spin text-blue-400" size={14} />
          <span className="text-slate-400 uppercase tracking-widest font-semibold">Live Engine</span>
        </div>
      </header>

      <main className="max-w-6xl mx-auto grid grid-cols-1 md:grid-cols-3 gap-6">
        
        {/* Left: Simulation Control */}
        <div className="bg-slate-800 p-6 rounded-2xl border border-slate-700 shadow-2xl">
          <div className="flex items-center gap-2 mb-4 text-blue-400">
            <Activity size={20} />
            <h2 className="font-bold uppercase text-sm tracking-wider">Control Panel</h2>
          </div>
          <p className="text-slate-400 text-sm mb-6 leading-relaxed">
            Sending clicks for <code className="text-blue-300 bg-blue-900/30 px-1 rounded">user_789</code>. 
            Server-side fingerprinting will prevent duplicates for 60 minutes.
          </p>
          
          <button
            onClick={sendClick}
            disabled={loading}
            className="w-full bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 py-4 rounded-xl font-bold flex items-center justify-center gap-3 transition-all active:scale-95 shadow-lg shadow-blue-900/20"
          >
            {loading ? <RefreshCw className="animate-spin" /> : <MousePointer2 size={18} />}
            {loading ? "Syncing Kafka..." : "Simulate Ad Click"}
          </button>
          
          {lastFingerprint && (
            <div className="mt-6 p-4 bg-slate-900/80 rounded-xl border border-slate-700">
              <span className="text-[10px] text-slate-500 uppercase font-bold block mb-1">Active Fingerprint</span>
              <div className="text-xs font-mono text-emerald-400 break-all leading-tight">
                {lastFingerprint}
              </div>
            </div>
          )}
        </div>

        {/* Right: Stats and Chart */}
        <div className="md:col-span-2 space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
            <div className="bg-slate-800 p-6 rounded-2xl border border-slate-700 shadow-xl relative overflow-hidden">
              <h3 className="text-slate-400 text-sm font-medium mb-1">Unique Conversions</h3>
              <div className="text-5xl font-black text-white mb-2">
                {totalClicks.toLocaleString()}
              </div>
              <div className="flex items-center gap-1 text-emerald-400 text-xs font-bold">
                <CheckCircle size={14} /> Verified via ClickHouse
              </div>
              <div className="absolute top-0 right-0 p-4 opacity-10">
                <BarChart3 size={80} />
              </div>
            </div>

            <div className="bg-slate-800 p-6 rounded-2xl border border-slate-700 shadow-xl">
              <h3 className="text-slate-400 text-sm font-medium mb-4">Real-time Velocity</h3>
              <div className="h-16 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={history}>
                    <Area type="monotone" dataKey="clicks" stroke="#3b82f6" fill="#3b82f6" fillOpacity={0.1} strokeWidth={2} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Main Chart Card */}
          <div className="bg-slate-800 p-6 rounded-2xl border border-slate-700 shadow-xl h-80">
            <h3 className="text-slate-400 text-sm font-medium mb-6">Aggregate Growth Trend</h3>
            <ResponsiveContainer width="100%" height="85%">
              <LineChart data={history}>
                <CartesianGrid strokeDasharray="3 3" stroke="#334155" vertical={false} />
                <XAxis dataKey="time" stroke="#64748b" fontSize={10} tickLine={false} axisLine={false} />
                <YAxis stroke="#64748b" fontSize={10} tickLine={false} axisLine={false} />
                <Tooltip 
                  contentStyle={{ backgroundColor: '#1e293b', borderRadius: '12px', border: '1px solid #334155', fontSize: '12px' }}
                  itemStyle={{ color: '#60a5fa' }}
                />
                <Line 
                  type="stepAfter" 
                  dataKey="clicks" 
                  stroke="#3b82f6" 
                  strokeWidth={3} 
                  dot={{ r: 4, fill: '#3b82f6', strokeWidth: 2, stroke: '#1e293b' }} 
                  activeDot={{ r: 6 }} 
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </main>
    </div>
  );
}

export default App;