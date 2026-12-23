import React from 'react';
import ReactECharts from 'echarts-for-react';
import { useChartTheme } from '@/lib/chartTheme';

interface DetectionTrendChartProps {
  timeline?: Array<{ timestamp: string; count: number }>;
}

export const DetectionTrendChart: React.FC<DetectionTrendChartProps> = ({ timeline }) => {
  // real hourly counts from /dashboard/metrics (last 24 h, oldest first), in the viewer's local time
  const points = timeline ?? [];
  const hours = points.map((p) => new Date(p.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
  const values = points.map((p) => p.count);

  const c = useChartTheme();
  const option = {
    backgroundColor: 'transparent',
    tooltip: {
      trigger: 'axis',
      backgroundColor: c.tooltipBg,
      borderColor: c.tooltipBorder,
      textStyle: { color: c.text, fontSize: 12 },
    },
    grid: {
      top: 15,
      left: 35,
      right: 15,
      bottom: 25,
      containLabel: true,
    },
    xAxis: {
      type: 'category',
      data: hours,
      boundaryGap: false,
      axisLine: { lineStyle: { color: c.line } },
      axisLabel: { color: c.axis, fontSize: 11, interval: 2 },
    },
    yAxis: {
      type: 'value',
      minInterval: 1,
      splitLine: { lineStyle: { color: c.grid, type: 'dashed' } },
      axisLabel: { color: c.axis, fontSize: 11 },
    },
    series: [
      {
        name: 'Security Events',
        type: 'line',
        smooth: true,
        data: values,
        symbolSize: 6,
        itemStyle: { color: '#6366F1' },
        lineStyle: { width: 2.5, color: '#6366F1' },
        areaStyle: {
          color: {
            type: 'linear',
            x: 0,
            y: 0,
            x2: 0,
            y2: 1,
            colorStops: [
              { offset: 0, color: 'rgba(99, 102, 241, 0.45)' },
              { offset: 1, color: 'rgba(99, 102, 241, 0.0)' },
            ],
          },
        },
      },
    ],
  };

  return <ReactECharts key={c.mode} option={option} style={{ height: '240px', width: '100%' }} />;
};

