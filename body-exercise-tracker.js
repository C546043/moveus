const HIP_ABDUCTION = {
  name: '힙 어브덕션',
  url: './MOVE-US-hip-abduction-training-data.json',
  phase: 'climb',
  labels: { base: 'pose-1', left: 'pose-2', right: 'pose-3' }
};
const WALL_ANGEL = {
  phase: 'cook',
  labels: { raised: 'raised', base: 'base', idle: 'idle' }
};
const BODY_EXERCISE_CONFIDENCE = .65;
const BODY_EXERCISE_STABLE_HITS = 3;
const BODY_EXERCISE_INTERVAL_MS = 120;
const BODY_EXERCISE_LOST_POSE_MS = 1200;

const bodyExerciseModels = new Map();
let bodyExerciseRun = null;
let bodyExerciseClassificationPending = false;

function prepareBodyExerciseModel(exercise) {
  if (bodyExerciseModels.has(exercise)) return bodyExerciseModels.get(exercise);
  const state = { model: null, error: '' };
  bodyExerciseModels.set(exercise, state);

  const labels = Object.values(exercise.labels);
  loadPoseTrainingSamples({
    url: exercise.url,
    featureVersion: BODY_POSE_FORMAT.version,
    inputSize: BODY_POSE_FORMAT.columns.length,
    labels,
    loadError: `${exercise.name} 학습 데이터를 불러오지 못했어요.`,
    versionError: `${exercise.name} 학습 데이터의 특징 버전이 다릅니다.`,
    sampleError: label => `${label} 자세의 샘플 형식이 올바르지 않아요.`
  })
    // 학습실의 전신 관절 모델과 동일한 설정으로 학습합니다.
    .then(samples => trainPoseClassifier(samples, labels, { normalize: false }))
    .then(model => { state.model = model; })
    .catch(error => {
      state.error = String(error?.message || error);
      console.warn(`[MOVE:US] ${exercise.name} 학습 오류:`, error);
    });
  return state;
}

function resetBodyExerciseTracker(resetErrors = false) {
  bodyExerciseRun = null;
  if (resetErrors) {
    for (const [exercise, state] of bodyExerciseModels) {
      if (state.error && !state.model) bodyExerciseModels.delete(exercise);
      else state.error = '';
    }
  }
}

function isCurrentBodyExerciseRun(run) {
  return run === bodyExerciseRun &&
    run.segment === (run.exercise === HIP_ABDUCTION ? climbSection : cookSet) &&
    run.cameraGeneration === squatGeneration && squatCameraActive &&
    screenMode === 'game' && gamePhase === run.exercise.phase && !gamePaused;
}

function acceptBodyExerciseLabel(run, label) {
  if (!label) {
    run.candidate = null;
    run.hits = 0;
    return;
  }
  run.hits = label === run.candidate ? run.hits + 1 : 1;
  run.candidate = label;
  if (run.hits < BODY_EXERCISE_STABLE_HITS) return;

  if (label === run.exercise.labels.base) {
    if (run.phase === 'lifted') run.repPending = true;
    run.phase = 'ready';
  } else if (label === run.expected) {
    if (run.phase === 'ready') run.phase = 'lifted';
  } else {
    // 힙 어브덕션의 반대쪽 다리와 월 엔젤의 대기 자세는 동작을 초기화합니다.
    run.phase = 'base';
  }
}

function wallAngelArmPose([shoulder, elbow, wrist]) {
  const upperArm = Math.hypot(elbow.x - shoulder.x, elbow.y - shoulder.y);
  const forearm = Math.hypot(wrist.x - elbow.x, wrist.y - elbow.y);
  if (upperArm < 8 || forearm < 8) return null;

  const elbowRise = (shoulder.y - elbow.y) / upperArm;
  const wristRise = (elbow.y - wrist.y) / forearm;
  const angle = poseJointAngle(shoulder, elbow, wrist);
  if (elbowRise <= -.6 && wrist.y > shoulder.y) return WALL_ANGEL.labels.idle;
  if (wrist.y >= shoulder.y || wristRise < .55) return 'transition';
  if (elbowRise >= .5 && angle >= 120) return WALL_ANGEL.labels.raised;
  if (elbowRise >= -.6 && elbowRise <= .45 && angle >= 45 && angle <= 125) {
    return WALL_ANGEL.labels.base;
  }
  return 'transition';
}

function wallAngelPose(pose, video) {
  // 양팔이 프레임 안에 있으면 골반이나 다리 좌표 없이도 판별합니다.
  const { width, height } = poseCoordinateSize(pose, video);
  const scaleX = (video?.videoWidth || width) / width;
  const scaleY = (video?.videoHeight || height) / height;
  const arms = [[5, 7, 9], [6, 8, 10]].map(indices => {
    const points = indices.map(index => pose.keypoints?.[index]);
    if (points.some(point => !point || !(poseScore(point) >= .25) ||
        !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
        point.x < 0 || point.x > width || point.y < 0 || point.y > height)) return null;
    return wallAngelArmPose(points.map(point => ({ x: point.x * scaleX, y: point.y * scaleY })));
  });
  if (!arms[0] || !arms[1]) return null;
  return arms[0] === arms[1] ? arms[0] : 'transition';
}

function wallAngelHint() {
  const run = bodyExerciseRun;
  if (!squatCameraActive || gamePaused || !run || run.exercise !== WALL_ANGEL) {
    return '양팔을 W → Y → W로 움직이세요.';
  }
  if (!run.armsVisible) return '양쪽 어깨·팔꿈치·손목이 화면에 보이게 해 주세요.';
  if (run.phase === 'lifted') return 'Y 인식 · 양팔을 W로 내리세요.';
  if (run.phase === 'ready') return 'W 인식 · 양팔을 Y로 올리세요.';
  return '팔꿈치를 굽혀 양팔로 W를 만드세요.';
}

async function classifyBodyExercise(run, state, inputs) {
  bodyExerciseClassificationPending = true;
  try {
    const [result] = await state.model.classify(inputs);
    if (!isCurrentBodyExerciseRun(run)) return;
    const label = result?.confidence >= BODY_EXERCISE_CONFIDENCE &&
      Object.values(run.exercise.labels).includes(result.label) ? result.label : null;
    acceptBodyExerciseLabel(run, label);
  } catch (error) {
    if (!isCurrentBodyExerciseRun(run)) return;
    state.error = '자세 분류 중 오류가 발생했어요.';
    resetBodyExerciseTracker();
    console.warn(`[MOVE:US] ${run.exercise.name} 분류 오류:`, error);
  } finally {
    bodyExerciseClassificationPending = false;
  }
}

function updateBodyExerciseTracker() {
  const climbing = CLIMB_PHASES.includes(gamePhase);
  if (screenMode !== 'game' || (!climbing && !COOK_PHASES.includes(gamePhase))) {
    resetBodyExerciseTracker();
    return;
  }

  const exercise = climbing ? HIP_ABDUCTION : WALL_ANGEL;
  const rightSide = climbSection % 2 === 0;
  const limit = climbing ? workout.climb.reps : workout.cook.reps;
  const count = climbing ? ladderStep : cookReps;
  const state = climbing && squatCameraActive && gamePhase !== 'climbExit'
    ? prepareBodyExerciseModel(HIP_ABDUCTION) : null;
  if (gamePhase !== exercise.phase || gamePaused || !squatCameraActive ||
      (climbing && (!state?.model || state.error))) {
    resetBodyExerciseTracker();
    return;
  }

  const now = Date.now();
  if (!bodyExerciseRun || !isCurrentBodyExerciseRun(bodyExerciseRun) ||
      now - bodyExerciseRun.lastValidAt > BODY_EXERCISE_LOST_POSE_MS) {
    const expected = climbing ? exercise.labels[rightSide ? 'right' : 'left'] : exercise.labels.raised;
    bodyExerciseRun = {
      exercise, segment: climbing ? climbSection : cookSet, cameraGeneration: squatGeneration,
      expected, phase: 'base', candidate: null, hits: 0, repPending: false,
      lastPose: null, lastValidAt: now, nextClassifyAt: 0, armsVisible: false
    };
  }
  const run = bodyExerciseRun;
  const animating = climbing ? ladderAnimation : cookAction;
  if (run.repPending && !animating && !spaceHeld && count < limit) {
    run.repPending = false;
    onActionDown();
    onActionUp();
  }

  const pose = squatPoses[0];
  if (!pose) {
    run.armsVisible = false;
    acceptBodyExerciseLabel(run, null);
  } else if (pose !== run.lastPose && (!climbing || !bodyExerciseClassificationPending) && now >= run.nextClassifyAt) {
    run.lastPose = pose;
    run.nextClassifyAt = now + BODY_EXERCISE_INTERVAL_MS;
    if (!climbing) {
      const wallPose = wallAngelPose(pose, squatVideo?.elt);
      run.armsVisible = wallPose !== null;
      if (run.armsVisible) run.lastValidAt = now;
      acceptBodyExerciseLabel(run, wallPose === 'transition' ? null : wallPose);
      return;
    }
    const inputs = bodyPoseInputs(pose, squatVideo?.elt);
    if (inputs) {
      run.lastValidAt = now;
      classifyBodyExercise(run, state, inputs);
    } else acceptBodyExerciseLabel(run, null);
  }
}
