import React from 'react';
import ReactECharts from 'echarts-for-react';

interface AttackCategoryChartProps {
  categories?: Record<string, number>;
}

export const AttackCategoryChart: React.FC<AttackCategoryChartProps> = ({ categories = {} }) => {
  const catNames = Object.keys(categories).length
    ? Object.keys(categories).map((k) => k.replace(/_/g, ' '))
    : ['Credential Access', 'Discovery', 'Initial Access', 'Command & Control', 'Exfiltration'];

  const catValues = Object.keys(categories).length
    ? Object.values(categories)
    : [14, 9, 6, 4, 3];

  const option = {
    backgroundColor: 'transparent',
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      backgroundColor: '#151924',
      borderColor: 'rgba(255,255,255,0.1)',
      textStyle: { color: '#E5E7EB', fontSize: 12 },
    },
    grid: {
      top: 10,
      left: 10,
      right: 25,
      bottom: 10,
      containLabel: true,
    },
    xAxis: {
      type: 'value',
      splitLine: { lineStyle: { color: 'rgba(255,255,255,0.05)', type: 'dashed' } },
      axisLabel: { color: '#9CA3AF', fontSize: 11 },
    },
    yAxis: {
      type: 'category',
      data: catNames,
      axisLine: { lineStyle: { color: 'rgba(255,255,255,0.1)' } },
      axisLabel: { color: '#D1D5DB', fontSize: 11 },
    },
    series: [
      {
        name: 'Incidents',
        type: 'bar',
        data: catValues,
        itemStyle: {
          color: '#4F46E5',
          borderRadius: [0, 4, 4, 0],
        },
        barWidth: '50%',
      },
    ],
  };

  return <ReactECharts option={option} style={{ height: '220px', width: '100%' }} />;
};

