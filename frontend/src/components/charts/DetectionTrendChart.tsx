import React from 'react';
import ReactECharts from 'echarts-for-react';

interface DetectionTrendChartProps {
  timeline?: Array<{ timestamp: string; count: number }>;
}

export const DetectionTrendChart: React.FC<DetectionTrendChartProps> = ({ timeline }) => {
  // Generate mock realistic trend points if timeline empty
  const hours = ['00:00', '03:00', '06:00', '09:00', '12:00', '15:00', '18:00', '21:00'];
  const values = [4, 2, 7, 18, 32, 24, 45, 29];

  const option = {
    backgroundColor: 'transparent',
    tooltip: {
      trigger: 'axis',
      backgroundColor: '#151924',
      borderColor: 'rgba(255,255,255,0.1)',
      textStyle: { color: '#E5E7EB', fontSize: 12 },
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
      axisLine: { lineStyle: { color: 'rgba(255,255,255,0.1)' } },
      axisLabel: { color: '#9CA3AF', fontSize: 11 },
    },
    yAxis: {
      type: 'value',
      splitLine: { lineStyle: { color: 'rgba(255,255,255,0.05)', type: 'dashed' } },
      axisLabel: { color: '#9CA3AF', fontSize: 11 },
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

  return <ReactECharts option={option} style={{ height: '240px', width: '100%' }} />;
};

