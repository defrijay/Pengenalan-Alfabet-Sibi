import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { LabHomePage } from './LabHomePage';
import { NetworkConditionsPage } from './NetworkConditionsPage';
import { SixConditionsPage } from './SixConditionsPage';
import { IoTDataLogPage } from './IoTDataLogPage';
import { CloudBenchmarkPage } from './CloudBenchmarkPage';
import { OutputTestPage } from './OutputTestPage';
import { DistanceSensorPage } from './DistanceSensorPage';
import { LightSensorPage } from './LightSensorPage';
import { LdrCalibrationPage } from './LdrCalibrationPage';
import { LatencyPage } from './LatencyPage';
import { PathComparisonPage } from './PathComparisonPage';
import { PayloadPage } from './PayloadPage';
import { ReliabilityPage } from './ReliabilityPage';
import { GuidanceExperimentPage } from './GuidanceExperimentPage';
import { ThresholdGridPage } from './ThresholdGridPage';

export const LabRouter: React.FC = () => {
    return (
        <Routes>
            <Route index element={<LabHomePage />} />
            <Route path="jaringan" element={<NetworkConditionsPage />} />
            <Route path="kondisi-citra" element={<SixConditionsPage />} />
            <Route path="output" element={<OutputTestPage />} />
            <Route path="jarak" element={<DistanceSensorPage />} />
            <Route path="cahaya" element={<LightSensorPage />} />
            <Route path="kalibrasi" element={<LdrCalibrationPage />} />
            <Route path="latensi" element={<LatencyPage />} />
            <Route path="perbandingan-jalur" element={<PathComparisonPage />} />
            <Route path="benchmark" element={<CloudBenchmarkPage />} />
            <Route path="payload" element={<PayloadPage />} />
            <Route path="keandalan" element={<ReliabilityPage />} />
            <Route path="panduan" element={<GuidanceExperimentPage />} />
            <Route path="ambang" element={<ThresholdGridPage />} />
            <Route path="data" element={<IoTDataLogPage />} />
            <Route path="*" element={<Navigate to="/lab" replace />} />
        </Routes>
    );
};

export default LabRouter;
