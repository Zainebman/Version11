import { DestinationSearchBar } from '@/components/navigation/DestinationSearchBar';
import { useDestinationVoiceInput } from '@/hooks/useDestinationVoiceInput';
import { RouteVectorCard } from '@/components/navigation/RouteVectorCard';
import { hapticFeedback } from '@/services/accessibility';
import { api } from '@/services/apiClient';
import {
  fetchNavigationRoute,
  getNavigationCopy,
  getNextActionableStepIndex,
  getTurnInstruction,
  haversineDistanceMeters,
  pointToPolylineDistanceMeters,
  type NavigationPoint,
  type NavigationRoute,
} from '@/services/navigationService';
import { speakNavigationCue, stopNavigationCue } from '@/services/navigationSpeech';
import {
  getHighAccuracyLocation,
  getLocationErrorMessage,
  watchHighAccuracyPosition,
} from '@/services/locationService';
import { useSettingsStore } from '@/stores/settingsStore';
import { FontAwesome5 } from '@expo/vector-icons';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Location from 'expo-location';
import { router } from 'expo-router';
import React, { startTransition, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Linking,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

const TURN_GEOFENCE_METERS = 8;
const CONTINUE_STRAIGHT_MIN_METERS = 25;
const CONTINUE_CUE_INTERVAL_MS = 14000;
const CONTINUE_CUE_MOVEMENT_METERS = 28;
const LOCATION_UPDATE_INTERVAL_MS = 2000;
const OFF_ROUTE_DISTANCE_METERS = 45;
const WEAK_GPS_ACCURACY_METERS = 35;

export default function NavigationScreen() {
  const language = useSettingsStore((state) => state.settings.language);
  const fontScale = useSettingsStore((state) => state.settings.font_scale);
  const copy = getNavigationCopy(language);
  const voiceCopy =
    language === 'fr'
      ? {
          listening: 'Ecoute...',
          microphonePermissionBody: 'L acces micro est necessaire pour dicter une destination.',
          noSpeechDetected: 'Aucune parole detectee. Reessayez.',
          processingVoice: 'Analyse de la destination...',
          voiceInputFailed: 'Impossible de traiter la destination dictee pour le moment.',
          voiceInputLabel: 'Dicter la destination',
        }
      : language === 'ar'
        ? {
            listening: 'جارٍ الاستماع...',
            microphonePermissionBody: 'إذن الميكروفون مطلوب لالتقاط الوجهة المنطوقة.',
            noSpeechDetected: 'لم يتم التقاط أي كلام. حاول مرة أخرى.',
            processingVoice: 'جارٍ تحليل الوجهة...',
            voiceInputFailed: 'تعذر معالجة الوجهة المنطوقة الآن.',
            voiceInputLabel: 'تحدث بالوجهة',
          }
        : {
            listening: 'Listening...',
            microphonePermissionBody:
              'Microphone access is required to capture a spoken destination.',
            noSpeechDetected: 'No speech was detected. Please try again.',
            processingVoice: 'Processing destination...',
            voiceInputFailed: 'Unable to process the spoken destination right now.',
            voiceInputLabel: 'Speak destination',
          };
  const {
    clearError: clearVoiceInputError,
    error: voiceInputError,
    isProcessing: isProcessingVoiceDestination,
    isRecording: isDestinationRecording,
    startRecording: startDestinationRecording,
    stopRecording: stopDestinationRecording,
  } = useDestinationVoiceInput({
    messages: {
      microphonePermissionBody: voiceCopy.microphonePermissionBody,
      noSpeechDetected: voiceCopy.noSpeechDetected,
      voiceInputFailed: voiceCopy.voiceInputFailed,
    },
  });

  const [destination, setDestination] = useState('');
  const [route, setRoute] = useState<NavigationRoute | null>(null);
  const [currentLocation, setCurrentLocation] = useState<NavigationPoint | null>(null);
  const [distanceToDestination, setDistanceToDestination] = useState<number | null>(null);
  const [distanceToStep, setDistanceToStep] = useState<number | null>(null);
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [gpsWarning, setGpsWarning] = useState<string | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [isArrived, setIsArrived] = useState(false);
  const [isLoadingRoute, setIsLoadingRoute] = useState(false);
  const [isRecalculating, setIsRecalculating] = useState(false);
  const [currentStepIndex, setCurrentStepIndex] = useState(0);

  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [locationPermission, requestLocationPermission] = Location.useForegroundPermissions();

  const watchRef = useRef<Location.LocationSubscription | null>(null);
  const headingRef = useRef<Location.LocationSubscription | null>(null);
  const headingValueRef = useRef(0);
  const routeRef = useRef<NavigationRoute | null>(null);
  const destinationRef = useRef<NavigationPoint | null>(null);
  const currentStepIndexRef = useRef(0);
  const lastStraightCueAtRef = useRef(0);
  const lastStraightCueLocationRef = useRef<NavigationPoint | null>(null);
  const lastTurnCueStepRef = useRef(-1);
  const lastWeakGpsCueAtRef = useRef(0);
  const arrivalAnnouncedRef = useRef(false);
  const recalcInFlightRef = useRef(false);

  const nextStep = route?.steps[currentStepIndex] ?? null;
  const nextWaypoint = nextStep ? { lat: nextStep.lat, lng: nextStep.lng } : null;
  const destinationPoint = route ? { lat: route.dest_lat, lng: route.dest_lng } : null;
  const providerLabel =
    route?.provider === 'mapbox'
      ? 'Mapbox Walking'
      : route?.provider === 'osrm'
        ? 'OSRM Pedestrian'
        : '--';

  useEffect(() => {
    return () => {
      watchRef.current?.remove();
      watchRef.current = null;
      headingRef.current?.remove();
      headingRef.current = null;
      currentStepIndexRef.current = 0;
      lastStraightCueAtRef.current = 0;
      lastStraightCueLocationRef.current = null;
      lastTurnCueStepRef.current = -1;
      lastWeakGpsCueAtRef.current = 0;
      arrivalAnnouncedRef.current = false;
      recalcInFlightRef.current = false;
      routeRef.current = null;
      destinationRef.current = null;
      void stopNavigationCue();
    };
  }, []);

  useEffect(() => {
    if (cameraPermission?.granted && cameraError) {
      setCameraError(null);
    }
  }, [cameraError, cameraPermission?.granted]);

  function clearTracking() {
    watchRef.current?.remove();
    watchRef.current = null;
    headingRef.current?.remove();
    headingRef.current = null;
  }

  function resetRuntimeFlags() {
    currentStepIndexRef.current = 0;
    lastStraightCueAtRef.current = 0;
    lastStraightCueLocationRef.current = null;
    lastTurnCueStepRef.current = -1;
    lastWeakGpsCueAtRef.current = 0;
    arrivalAnnouncedRef.current = false;
    recalcInFlightRef.current = false;
  }

  function resetNavigation(clearRoute: boolean) {
    clearTracking();
    resetRuntimeFlags();
    routeRef.current = clearRoute ? null : routeRef.current;
    destinationRef.current = clearRoute ? null : destinationRef.current;
    void stopNavigationCue();

    if (!clearRoute) {
      return;
    }

    startTransition(() => {
      setRoute(null);
      setCurrentLocation(null);
      setCurrentStepIndex(0);
      setDistanceToDestination(null);
      setDistanceToStep(null);
      setGpsAccuracy(null);
      setGpsWarning(null);
      setRouteError(null);
      setIsArrived(false);
      setIsLoadingRoute(false);
      setIsRecalculating(false);
    });
  }

  function resolveRouteError(error: unknown) {
    const fallback = copy.routeUnavailable;
    if (!(error instanceof Error) || !error.message) {
      return fallback;
    }

    const message = error.message.toLowerCase();
    if (message.includes('destination not found')) {
      return copy.destinationNotFound;
    }
    if (message.includes('no route')) {
      return copy.noRouteFound;
    }
    if (
      message.includes('timed out') ||
      message.includes('unable to reach the backend') ||
      message.includes('network request failed')
    ) {
      return copy.routeUnavailable;
    }
    return error.message;
  }

  async function ensureRequiredPermissions() {
    let cameraGranted = cameraPermission?.granted ?? false;
    let locationGranted = locationPermission?.granted ?? false;

    if (!cameraGranted) {
      const response = await requestCameraPermission();
      cameraGranted = response.granted;
    }

    if (!locationGranted) {
      const response = await requestLocationPermission();
      locationGranted = response.granted;
    }

    if (!cameraGranted) {
      throw new Error(copy.cameraPermissionBody);
    }

    if (!locationGranted) {
      throw new Error(copy.locationPermissionBody);
    }
  }

  function updateUiForPosition(
    locationPoint: NavigationPoint,
    values: {
      distanceStep: number | null;
      distanceDestination: number | null;
      accuracy: number | null;
      warning: string | null;
    }
  ) {
    const { distanceStep, distanceDestination, accuracy, warning } = values;
    startTransition(() => {
      setCurrentLocation(locationPoint);
      setDistanceToStep(distanceStep);
      setDistanceToDestination(distanceDestination);
      setGpsAccuracy(accuracy);
      setGpsWarning(warning);
    });
  }

  async function recalculateRoute(from: NavigationPoint) {
    const activeRoute = routeRef.current;
    if (!activeRoute) {
      recalcInFlightRef.current = false;
      return;
    }

    startTransition(() => {
      setIsRecalculating(true);
      setRouteError(null);
    });

    try {
      const refreshedRoute = await fetchNavigationRoute({
        origin_lat: from.lat,
        origin_lng: from.lng,
        dest_lat: activeRoute.dest_lat,
        dest_lng: activeRoute.dest_lng,
        destination: activeRoute.destination_label ?? destination.trim(),
        language,
        travel_mode: 'walking',
      });

      if (!refreshedRoute.steps.length) {
        throw new Error(copy.noRouteFound);
      }

      const nextIndex = getNextActionableStepIndex(refreshedRoute.steps, 0);
      routeRef.current = refreshedRoute;
      destinationRef.current = { lat: refreshedRoute.dest_lat, lng: refreshedRoute.dest_lng };
      currentStepIndexRef.current = nextIndex;
      lastTurnCueStepRef.current = -1;
      lastStraightCueAtRef.current = 0;
      lastStraightCueLocationRef.current = null;

      startTransition(() => {
        setRoute(refreshedRoute);
        setCurrentStepIndex(nextIndex);
        setDistanceToStep(
          haversineDistanceMeters(from, {
            lat: refreshedRoute.steps[nextIndex].lat,
            lng: refreshedRoute.steps[nextIndex].lng,
          })
        );
        setDistanceToDestination(
          haversineDistanceMeters(from, {
            lat: refreshedRoute.dest_lat,
            lng: refreshedRoute.dest_lng,
          })
        );
        setIsRecalculating(false);
      });
    } catch (error) {
      startTransition(() => {
        setIsRecalculating(false);
        setRouteError(resolveRouteError(error));
      });
    } finally {
      recalcInFlightRef.current = false;
    }
  }

  function finishNavigation() {
    if (arrivalAnnouncedRef.current) {
      return;
    }

    arrivalAnnouncedRef.current = true;
    clearTracking();
    void hapticFeedback('success');
    void speakNavigationCue(copy.arrived, language, { interrupt: true });

    startTransition(() => {
      setIsArrived(true);
      setDistanceToDestination(0);
      setDistanceToStep(0);
      setIsRecalculating(false);
    });
  }

  function handlePositionUpdate(position: Location.LocationObject) {
    const activeRoute = routeRef.current;
    const routeDestination = destinationRef.current;
    const activeStep = activeRoute?.steps[currentStepIndexRef.current] ?? null;
    const locationPoint = {
      lat: position.coords.latitude,
      lng: position.coords.longitude,
    };
    const accuracy = typeof position.coords.accuracy === 'number' ? position.coords.accuracy : null;
    const warning = accuracy !== null && accuracy > WEAK_GPS_ACCURACY_METERS ? copy.gpsWeak : null;
    const distanceDestination = routeDestination
      ? haversineDistanceMeters(locationPoint, routeDestination)
      : null;
    const distanceStep = activeStep
      ? haversineDistanceMeters(locationPoint, { lat: activeStep.lat, lng: activeStep.lng })
      : null;

    updateUiForPosition(locationPoint, {
      distanceStep,
      distanceDestination,
      accuracy,
      warning,
    });

    if (warning && Date.now() - lastWeakGpsCueAtRef.current > 30000) {
      lastWeakGpsCueAtRef.current = Date.now();
      void speakNavigationCue(copy.gpsWeak, language);
    }

    if (!activeRoute || !activeStep || distanceStep === null) {
      return;
    }

    void api
      .post('/navigation/location', {
        latitude: locationPoint.lat,
        longitude: locationPoint.lng,
        heading: headingValueRef.current,
        accuracy: position.coords.accuracy,
        step_lat: activeStep.lat,
        step_lng: activeStep.lng,
        language,
      })
      .catch(() => undefined);

    if (
      activeRoute.geometry.length >= 2 &&
      routeDestination &&
      !recalcInFlightRef.current &&
      pointToPolylineDistanceMeters(locationPoint, activeRoute.geometry) > OFF_ROUTE_DISTANCE_METERS
    ) {
      recalcInFlightRef.current = true;
      void speakNavigationCue(copy.recalculating, language, { interrupt: true });
      void recalculateRoute(locationPoint);
      return;
    }

    if (activeStep.maneuver_type === 'arrive') {
      if (distanceStep <= TURN_GEOFENCE_METERS) {
        finishNavigation();
      }
      return;
    }

    if (distanceStep <= TURN_GEOFENCE_METERS && lastTurnCueStepRef.current !== currentStepIndexRef.current) {
      lastTurnCueStepRef.current = currentStepIndexRef.current;
      void hapticFeedback('medium');
      void speakNavigationCue(getTurnInstruction(activeStep, language, 'now'), language, {
        interrupt: true,
      });

      const nextIndex = getNextActionableStepIndex(activeRoute.steps, currentStepIndexRef.current + 1);
      const nextRouteStep = activeRoute.steps[nextIndex] ?? null;
      currentStepIndexRef.current = nextIndex;
      lastStraightCueAtRef.current = 0;
      lastStraightCueLocationRef.current = locationPoint;

      startTransition(() => {
        setCurrentStepIndex(nextIndex);
        setDistanceToStep(
          nextRouteStep
            ? haversineDistanceMeters(locationPoint, {
                lat: nextRouteStep.lat,
                lng: nextRouteStep.lng,
              })
            : 0
        );
      });
      return;
    }

    if (distanceStep <= CONTINUE_STRAIGHT_MIN_METERS) {
      return;
    }

    const now = Date.now();
    const movedEnough =
      !lastStraightCueLocationRef.current ||
      haversineDistanceMeters(locationPoint, lastStraightCueLocationRef.current) >= CONTINUE_CUE_MOVEMENT_METERS;
    const timeReady = now - lastStraightCueAtRef.current >= CONTINUE_CUE_INTERVAL_MS;

    if (!movedEnough || !timeReady) {
      return;
    }

    lastStraightCueAtRef.current = now;
    lastStraightCueLocationRef.current = locationPoint;
    void speakNavigationCue(copy.continueStraight, language);
  }

  async function startNavigation(destinationOverride?: string) {
    const requestedDestination = (destinationOverride ?? destination).trim();
    if (!requestedDestination) {
      setRouteError(copy.destinationNotFound);
      return;
    }

    resetNavigation(false);
    routeRef.current = null;
    destinationRef.current = null;
    startTransition(() => {
      setRoute(null);
      setCurrentLocation(null);
      setCurrentStepIndex(0);
      setDistanceToDestination(null);
      setDistanceToStep(null);
      setGpsAccuracy(null);
      setGpsWarning(null);
      setIsRecalculating(false);
    });
    setRouteError(null);
    setIsArrived(false);
    setIsLoadingRoute(true);

    try {
      await ensureRequiredPermissions();
      const originFix = await getHighAccuracyLocation({
        allowCached: true,
        bestForNavigation: true,
        maxAgeMs: 12000,
        requiredAccuracyMeters: 25,
        timeoutMs: 15000,
      });
      const origin = { lat: originFix.latitude, lng: originFix.longitude };

      const fetchedRoute = await fetchNavigationRoute({
        origin_lat: origin.lat,
        origin_lng: origin.lng,
        destination: requestedDestination,
        language,
        travel_mode: 'walking',
      });

      if (!fetchedRoute.steps.length) {
        throw new Error(copy.noRouteFound);
      }

      const nextIndex = getNextActionableStepIndex(fetchedRoute.steps, 0);
      routeRef.current = fetchedRoute;
      destinationRef.current = { lat: fetchedRoute.dest_lat, lng: fetchedRoute.dest_lng };
      currentStepIndexRef.current = nextIndex;

      startTransition(() => {
        setCurrentLocation(origin);
        setRoute(fetchedRoute);
        setCurrentStepIndex(nextIndex);
        setDistanceToDestination(
          haversineDistanceMeters(origin, {
            lat: fetchedRoute.dest_lat,
            lng: fetchedRoute.dest_lng,
          })
        );
        setDistanceToStep(
          haversineDistanceMeters(origin, {
            lat: fetchedRoute.steps[nextIndex].lat,
            lng: fetchedRoute.steps[nextIndex].lng,
          })
        );
      });

      void hapticFeedback('success');
      void speakNavigationCue(copy.routeReady, language, { interrupt: true });

      headingRef.current = await Location.watchHeadingAsync((heading) => {
        const resolvedHeading =
          typeof heading.trueHeading === 'number' && heading.trueHeading >= 0
            ? heading.trueHeading
            : heading.magHeading;
        if (typeof resolvedHeading === 'number' && Number.isFinite(resolvedHeading)) {
          headingValueRef.current = resolvedHeading;
        }
      }).catch(() => null);

      watchRef.current = await watchHighAccuracyPosition(
        (position) => handlePositionUpdate(position),
        (error) => {
          const message = getLocationErrorMessage(error) || copy.gpsUnavailable;
          startTransition(() => {
            setRouteError(message);
          });
        },
        {
          bestForNavigation: true,
          distanceInterval: 5,
          timeInterval: LOCATION_UPDATE_INTERVAL_MS,
        }
      );
    } catch (error) {
      void hapticFeedback('error');
      startTransition(() => {
        setRouteError(resolveRouteError(error));
      });
    } finally {
      setIsLoadingRoute(false);
    }
  }

  const showCameraPreview = cameraPermission?.granted && !cameraError;
  const liveGuidanceText = isLoadingRoute
    ? copy.searchingRoute
    : isRecalculating
      ? copy.recalculating
      : isArrived
        ? copy.arrived
        : route && distanceToStep !== null && distanceToStep <= TURN_GEOFENCE_METERS
          ? getTurnInstruction(nextStep, language, 'now')
          : route
            ? distanceToStep !== null
              ? copy.continueStraight
              : copy.routeReady
            : routeError
              ? routeError
              : copy.livePreview;

  const upcomingTurnText = isArrived ? copy.arrived : getTurnInstruction(nextStep, language, 'upcoming');
  const permissionBody = !cameraPermission?.granted
    ? copy.cameraPermissionBody
    : !locationPermission?.granted
      ? copy.locationPermissionBody
      : null;
  const voiceStatusText = isDestinationRecording
    ? voiceCopy.listening
    : isProcessingVoiceDestination
      ? voiceCopy.processingVoice
      : null;
  const canStartNavigation =
    Boolean(destination.trim()) &&
    !isLoadingRoute &&
    !isDestinationRecording &&
    !isProcessingVoiceDestination;

  function handleDestinationChange(value: string) {
    clearVoiceInputError();
    setRouteError(null);
    setDestination(value);
  }

  async function handleVoiceDestinationPress() {
    setRouteError(null);
    clearVoiceInputError();

    if (isDestinationRecording) {
      try {
        const transcript = await stopDestinationRecording();
        if (!transcript) {
          return;
        }

        setDestination(transcript);
        await startNavigation(transcript);
      } catch {
        // Error state is already handled by the voice-input hook.
      }
      return;
    }

    try {
      await stopNavigationCue();
      await startDestinationRecording();
    } catch {
      // Error state is already handled by the voice-input hook.
    }
  }

  return (
    <View style={styles.container}>
      {showCameraPreview ? (
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          onMountError={() => setCameraError(copy.cameraPermissionBody)}
        />
      ) : (
        <View style={styles.cameraFallback} />
      )}
      <View pointerEvents="none" style={styles.cameraTint} />

      <SafeAreaView style={styles.safeArea}>
        <View style={styles.headerRow}>
          <TouchableOpacity
            style={styles.headerButton}
            onPress={() => {
              resetNavigation(true);
              router.back();
            }}
            accessibilityRole="button"
            accessibilityLabel={copy.back}
          >
            <FontAwesome5 name="arrow-left" size={18} color="#FFFFFF" />
          </TouchableOpacity>

          <View style={styles.headerTitleWrap}>
            <Text style={styles.headerEyebrow}>{copy.providerLabel}</Text>
            <Text style={styles.headerTitle}>{copy.screenTitle}</Text>
          </View>

          <View style={[styles.providerChip, !route && styles.providerChipMuted]}>
            <Text style={styles.providerChipText}>{route ? providerLabel : '--'}</Text>
          </View>
        </View>

        {gpsWarning ? (
          <View style={styles.warningBanner}>
            <FontAwesome5 name="satellite-dish" size={12} color="#FBBF24" />
            <Text style={styles.warningText}>{gpsWarning}</Text>
          </View>
        ) : null}

        {!route ? (
          <DestinationSearchBar
            accessibilityLabel={copy.destinationLabel}
            disabled={isLoadingRoute || isProcessingVoiceDestination}
            error={voiceInputError}
            isProcessingVoice={isProcessingVoiceDestination}
            isRecording={isDestinationRecording}
            onChangeText={handleDestinationChange}
            onMicPress={() => {
              void handleVoiceDestinationPress();
            }}
            onSubmit={() => {
              void startNavigation();
            }}
            placeholder={copy.destinationPlaceholder}
            statusText={voiceStatusText}
            value={destination}
            voiceButtonLabel={voiceCopy.voiceInputLabel}
          />
        ) : null}

        <View style={styles.overlayBody}>
          <View style={styles.guidanceCard}>
            <Text style={styles.guidanceLabel}>{copy.guidanceLabel}</Text>
            <Text style={[styles.guidanceText, { fontSize: 28 * fontScale }]}>{liveGuidanceText}</Text>
          </View>

          {!route ? (
            <KeyboardAvoidingView
              behavior={Platform.OS === 'ios' ? 'padding' : undefined}
              style={styles.setupShell}
            >
              <View style={styles.setupCard}>
                <Text style={styles.setupTitle}>{copy.destinationLabel}</Text>
                <Text style={styles.setupBody}>
                  {permissionBody ?? copy.setupHint}
                </Text>

                {routeError ? <Text style={styles.errorText}>{routeError}</Text> : null}
                {cameraError ? <Text style={styles.errorText}>{cameraError}</Text> : null}

                <View style={styles.permissionRow}>
                  <TouchableOpacity
                    style={styles.permissionButton}
                    onPress={() => {
                      if (cameraPermission?.canAskAgain === false) {
                        void Linking.openSettings();
                        return;
                      }
                      void requestCameraPermission();
                    }}
                  >
                    <FontAwesome5
                      name={cameraPermission?.granted ? 'check-circle' : 'camera'}
                      size={14}
                      color="#D7E4EA"
                    />
                    <Text style={styles.permissionButtonText}>{copy.cameraLabel}</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.permissionButton}
                    onPress={() => {
                      if (locationPermission?.canAskAgain === false) {
                        void Linking.openSettings();
                        return;
                      }
                      void requestLocationPermission();
                    }}
                  >
                    <FontAwesome5
                      name={locationPermission?.granted ? 'check-circle' : 'location-arrow'}
                      size={14}
                      color="#D7E4EA"
                    />
                    <Text style={styles.permissionButtonText}>{copy.locationLabel}</Text>
                  </TouchableOpacity>
                </View>

                <TouchableOpacity
                  style={[styles.primaryButton, !canStartNavigation && styles.buttonDisabled]}
                  onPress={() => {
                    void startNavigation();
                  }}
                  disabled={!canStartNavigation}
                >
                  {isLoadingRoute ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : (
                    <>
                      <FontAwesome5 name="route" size={16} color="#FFFFFF" />
                      <Text style={styles.primaryButtonText}>{copy.startNavigation}</Text>
                    </>
                  )}
                </TouchableOpacity>
              </View>
            </KeyboardAvoidingView>
          ) : (
            <View style={styles.navigationStack}>
              <View style={styles.turnCard}>
                <View>
                  <Text style={styles.turnLabel}>{copy.nextTurnLabel}</Text>
                  <Text style={[styles.turnText, { fontSize: 22 * fontScale }]}>{upcomingTurnText}</Text>
                </View>
                <View style={styles.turnMetrics}>
                  <Text style={styles.turnDistance}>
                    {distanceToStep !== null ? `${Math.max(0, Math.round(distanceToStep))} m` : '--'}
                  </Text>
                  <Text style={styles.turnMetricLabel}>{copy.nextTurnLabel}</Text>
                </View>
              </View>

              <RouteVectorCard
                currentLocation={currentLocation}
                destination={destinationPoint ?? nextWaypoint ?? { lat: 0, lng: 0 }}
                geometry={route.geometry}
                nextWaypoint={nextWaypoint}
                subtitle={route.destination_label || copy.destinationPlaceholder}
                title={copy.livePreview}
              />

              {routeError ? (
                <View style={styles.errorBanner}>
                  <FontAwesome5 name="exclamation-triangle" size={12} color="#FCA5A5" />
                  <Text style={styles.errorBannerText}>{routeError}</Text>
                </View>
              ) : null}

              <View style={styles.bottomDock}>
                <View style={styles.metricTile}>
                  <Text style={styles.metricValue}>
                    {distanceToDestination !== null ? `${Math.max(0, Math.round(distanceToDestination))} m` : '--'}
                  </Text>
                  <Text style={styles.metricLabel}>{copy.destinationDistance}</Text>
                </View>

                <View style={styles.metricTile}>
                  <Text style={styles.metricValue}>
                    {gpsAccuracy !== null ? `±${Math.max(1, Math.round(gpsAccuracy))} m` : '--'}
                  </Text>
                  <Text style={styles.metricLabel}>GPS</Text>
                </View>

                <View style={styles.actionRow}>
                  <TouchableOpacity
                    style={styles.secondaryButton}
                    onPress={() => {
                      const cue = isArrived
                        ? copy.arrived
                        : distanceToStep !== null && distanceToStep <= TURN_GEOFENCE_METERS
                          ? getTurnInstruction(nextStep, language, 'now')
                          : upcomingTurnText;
                      void speakNavigationCue(cue, language, { interrupt: true });
                    }}
                  >
                    <FontAwesome5 name="volume-up" size={14} color="#D7E4EA" />
                    <Text style={styles.secondaryButtonText}>{copy.repeat}</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.stopButton}
                    onPress={() => {
                      resetNavigation(true);
                    }}
                  >
                    <FontAwesome5 name="times" size={14} color="#FFFFFF" />
                    <Text style={styles.stopButtonText}>{copy.stop}</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          )}
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  actionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 16,
  },
  bottomDock: {
    backgroundColor: 'rgba(8, 18, 30, 0.92)',
    borderColor: 'rgba(80, 164, 214, 0.22)',
    borderRadius: 26,
    borderWidth: 1,
    padding: 18,
  },
  buttonDisabled: {
    opacity: 0.7,
  },
  cameraFallback: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#040A14',
  },
  cameraTint: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(3, 7, 16, 0.68)',
  },
  container: {
    flex: 1,
    backgroundColor: '#040A14',
  },
  errorText: {
    color: '#FCA5A5',
    fontSize: 13,
    lineHeight: 18,
  },
  errorBanner: {
    alignItems: 'center',
    backgroundColor: 'rgba(63, 16, 16, 0.9)',
    borderColor: 'rgba(248, 113, 113, 0.24)',
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  errorBannerText: {
    color: '#FCA5A5',
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
  },
  guidanceCard: {
    backgroundColor: 'rgba(9, 18, 30, 0.9)',
    borderColor: 'rgba(80, 164, 214, 0.22)',
    borderRadius: 28,
    borderWidth: 1,
    padding: 22,
  },
  guidanceLabel: {
    color: '#7DD3FC',
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 1,
    marginBottom: 8,
    textTransform: 'uppercase',
  },
  guidanceText: {
    color: '#FFFFFF',
    fontWeight: '800',
    lineHeight: 36,
  },
  headerButton: {
    alignItems: 'center',
    backgroundColor: 'rgba(10, 19, 31, 0.86)',
    borderColor: 'rgba(97, 135, 171, 0.28)',
    borderRadius: 24,
    borderWidth: 1,
    height: 48,
    justifyContent: 'center',
    width: 48,
  },
  headerEyebrow: {
    color: '#94A3B8',
    fontSize: 12,
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  headerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '800',
  },
  headerTitleWrap: {
    flex: 1,
  },
  input: {
    backgroundColor: 'rgba(3, 10, 18, 0.72)',
    borderColor: 'rgba(97, 135, 171, 0.2)',
    borderRadius: 18,
    borderWidth: 1,
    color: '#FFFFFF',
    fontSize: 17,
    minHeight: 58,
    paddingHorizontal: 18,
    paddingVertical: 14,
  },
  metricLabel: {
    color: '#94A3B8',
    fontSize: 12,
    marginTop: 6,
  },
  metricTile: {
    backgroundColor: 'rgba(4, 10, 18, 0.76)',
    borderRadius: 18,
    padding: 14,
  },
  metricValue: {
    color: '#FFFFFF',
    fontSize: 24,
    fontWeight: '800',
  },
  navigationStack: {
    gap: 16,
  },
  overlayBody: {
    flex: 1,
    gap: 16,
    justifyContent: 'space-between',
    paddingBottom: 10,
    paddingTop: 16,
  },
  permissionButton: {
    alignItems: 'center',
    backgroundColor: 'rgba(4, 10, 18, 0.76)',
    borderColor: 'rgba(97, 135, 171, 0.2)',
    borderRadius: 16,
    borderWidth: 1,
    flex: 1,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    minHeight: 48,
  },
  permissionButtonText: {
    color: '#D7E4EA',
    fontSize: 14,
    fontWeight: '700',
  },
  permissionRow: {
    flexDirection: 'row',
    gap: 12,
  },
  primaryButton: {
    alignItems: 'center',
    backgroundColor: '#0284C7',
    borderRadius: 20,
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'center',
    minHeight: 56,
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '800',
  },
  providerChip: {
    backgroundColor: 'rgba(6, 16, 26, 0.88)',
    borderColor: 'rgba(80, 164, 214, 0.24)',
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  providerChipMuted: {
    opacity: 0.7,
  },
  providerChipText: {
    color: '#D7E4EA',
    fontSize: 12,
    fontWeight: '700',
  },
  safeArea: {
    flex: 1,
    paddingHorizontal: 18,
    paddingTop: 8,
  },
  secondaryButton: {
    alignItems: 'center',
    backgroundColor: 'rgba(4, 10, 18, 0.76)',
    borderColor: 'rgba(97, 135, 171, 0.2)',
    borderRadius: 18,
    borderWidth: 1,
    flex: 1,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    minHeight: 50,
  },
  secondaryButtonText: {
    color: '#D7E4EA',
    fontSize: 14,
    fontWeight: '700',
  },
  setupBody: {
    color: '#94A3B8',
    fontSize: 14,
    lineHeight: 21,
  },
  setupCard: {
    backgroundColor: 'rgba(9, 18, 30, 0.92)',
    borderColor: 'rgba(80, 164, 214, 0.22)',
    borderRadius: 30,
    borderWidth: 1,
    gap: 16,
    padding: 22,
  },
  setupShell: {
    flex: 1,
    justifyContent: 'center',
  },
  setupTitle: {
    color: '#FFFFFF',
    fontSize: 24,
    fontWeight: '800',
  },
  stopButton: {
    alignItems: 'center',
    backgroundColor: '#DC2626',
    borderRadius: 18,
    flex: 1,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    minHeight: 50,
  },
  stopButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  turnCard: {
    alignItems: 'center',
    backgroundColor: 'rgba(9, 18, 30, 0.92)',
    borderColor: 'rgba(80, 164, 214, 0.22)',
    borderRadius: 26,
    borderWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    padding: 20,
  },
  turnDistance: {
    color: '#38BDF8',
    fontSize: 24,
    fontWeight: '800',
    textAlign: 'right',
  },
  turnLabel: {
    color: '#94A3B8',
    fontSize: 12,
    letterSpacing: 1,
    marginBottom: 6,
    textTransform: 'uppercase',
  },
  turnMetricLabel: {
    color: '#94A3B8',
    fontSize: 11,
    marginTop: 4,
    textAlign: 'right',
  },
  turnMetrics: {
    marginLeft: 12,
  },
  turnText: {
    color: '#FFFFFF',
    fontWeight: '800',
    lineHeight: 28,
    maxWidth: 220,
  },
  warningBanner: {
    alignItems: 'center',
    backgroundColor: 'rgba(58, 34, 8, 0.88)',
    borderColor: 'rgba(251, 191, 36, 0.22)',
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 8,
    marginTop: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  warningText: {
    color: '#FDE68A',
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
  },
});
