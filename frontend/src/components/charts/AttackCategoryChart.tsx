import React from 'react';
import ReactECharts from 'echarts-for-react';
import { useChartTheme } from '@/lib/chartTheme';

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

  const c = useChartTheme();
  const option = {
    backgroundColor: 'transparent',
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      backgroundColor: c.tooltipBg,
      borderColor: c.tooltipBorder,
      textStyle: { color: c.text, fontSize: 12 },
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
      splitLine: { lineStyle: { color: c.grid, type: 'dashed' } },
      axisLabel: { color: c.axis, fontSize: 11 },
    },
    yAxis: {
      type: 'category',
      data: catNames,
      axisLine: { lineStyle: { color: c.line } },
      axisLabel: { color: c.axisStrong, fontSize: 11 },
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

  return <ReactECharts key={c.mode} option={option} style={{ height: '220px', width: '100%' }} />;
};

