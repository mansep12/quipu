use soroban_sdk::{
    contracttype,
    crypto::bn254::{Bn254Fr as Fr, Bn254G1Affine as G1, Bn254G2Affine as G2},
    vec,
    xdr::ToXdr,
    Bytes, BytesN, Env, Vec,
};

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Proof {
    pub a: BytesN<64>,
    pub b: BytesN<128>,
    pub c: BytesN<64>,
}

/// Decodes lowercase hex at compile time; a bad character fails the build.
const fn hex<const N: usize>(s: &str) -> [u8; N] {
    const fn nibble(c: u8) -> u8 {
        match c {
            b'0'..=b'9' => c - b'0',
            b'a'..=b'f' => c - b'a' + 10,
            _ => panic!("bad hex"),
        }
    }
    let s = s.as_bytes();
    assert!(s.len() == 2 * N);
    let mut out = [0u8; N];
    let mut i = 0;
    while i < N {
        out[i] = nibble(s[2 * i]) << 4 | nibble(s[2 * i + 1]);
        i += 1;
    }
    out
}

// Groth16 key of Semaphore v4, tree depth 10, official artifacts 4.13.0. Fixed in the
// wasm so anyone can see which circuit the contract accepts. Same encoding as
// packages/alarm/fixtures/vk.json: G1 = x ‖ y, G2 = x.c1 ‖ x.c0 ‖ y.c1 ‖ y.c0.
pub(crate) const ALPHA: [u8; 64] = hex(concat!(
    "245229d9b076b3c0e8a4d70bde8c1cccffa08a9fae7557b165b3b0dbd653e2c7",
    "253ec85988dbb84e46e94b5efa3373b47a000b4ac6c86b2d4b798d274a182302",
));
pub(crate) const BETA: [u8; 128] = hex(concat!(
    "07090a82e8fabbd39299be24705b92cf208ee8b3487f6f2b39ff27978a29a1db",
    "2424bcc1f60a5472685fd50705b2809626e170120acaf441e133a2bd5e61d244",
    "0ae1135cffdaf227c5dc266740607aa930bc3bd92ddc2b135086d9da2dfd3e2a",
    "2b86859fd3d55c9d150fb3f0aeba798826493dd73d357ab0f9fdaced9fc81829",
));
pub(crate) const GAMMA: [u8; 128] = hex(concat!(
    "198e9393920d483a7260bfb731fb5d25f1aa493335a9e71297e485b7aef312c2",
    "1800deef121f1e76426a00665e5c4479674322d4f75edadd46debd5cd992f6ed",
    "090689d0585ff075ec9e99ad690c3395bc4b313370b38ef355acdadcd122975b",
    "12c85ea5db8c6deb4aab71808dcb408fe3d1e7690c43d37b4ce6cc0166fa7daa",
));
pub(crate) const DELTA: [u8; 128] = hex(concat!(
    "300192ff2b9358b371328362eab85f10b3b256562986b0222f90fde6285b2031",
    "2b9b6d2f72c215474b76c58be1bc8113aed21efc4bfeb76d432fadd1a143ae55",
    "1afc92793b1e3c7bc0fff4d51b34c751d6fd4f0b684fd36a5eb31f2e7d59bd08",
    "27a4788df73ad8b0a3db6dd0366131faff0cf443fdbe689b1811275524fe4f5b",
));
pub(crate) const IC: [[u8; 64]; 5] = [
    hex(concat!("26e306f7f4400a8b466a46f73b1bb30628e8f53ae183179a89ea09bcab1abe8c", "1903a292e81db108e9af23cd1c7249087803195ef86af9d7aef43f671bbe28d5")),
    hex(concat!("05c92b5167e06202018a4b1c482dde448604793a2b6d734c3a59f599b457794f", "109890a7f2fcb50131c7e510faf117da23344b6e50403670b103e8b1b0fea27f")),
    hex(concat!("1fb6977c76473f7a1d148b69a5526768ac7032ce91f0e138973b3e4d30745fdf", "22846c8fc4704252020b4a141726ef713f5eda605ded818ee69d101490d5a8b6")),
    hex(concat!("079b1bc515838f1ad835d87623adef3b1673ca9735ab72d8fc938e206a524e58", "20d47a675b313cd4b857527f3e6ddd2b5646e5fd9f206aad5bcfaae6cb0958e6")),
    hex(concat!("064e79c61f6d53a00688e7f217a0c8579ba3daf9d4df5dec16f013a124413f15", "2383c6f75c1a392e6e1375277f1130c2274d8668773addb783207cf58cf4c0b6")),
];

/// Order r of the BN254 scalar field, big endian.
const R: [u8; 32] = hex("30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001");

/// `Fr::from_bytes` reduces modulo r without complaint, so values ≥ r must be rejected
/// first: otherwise `code + r` would be a second valid code for the same person.
pub fn is_canonical(x: &BytesN<32>) -> bool {
    x.to_array() < R
}

/// sha256(xdr(contract address) ‖ payment u32 BE ‖ round u32 BE)
pub fn topic(e: &Env, payment: u32, round: u32) -> BytesN<32> {
    let mut b = e.current_contract_address().to_xdr(e);
    b.append(&Bytes::from_array(e, &payment.to_be_bytes()));
    b.append(&Bytes::from_array(e, &round.to_be_bytes()));
    e.crypto().sha256(&b).to_bytes()
}

/// Semaphore's hash: keccak256(x) >> 8.
fn semaphore_hash(e: &Env, x: &BytesN<32>) -> BytesN<32> {
    let h = e.crypto().keccak256(&Bytes::from(x.clone())).to_array();
    let mut o = [0u8; 32];
    o[1..].copy_from_slice(&h[..31]);
    BytesN::from_array(e, &o)
}

fn g1(e: &Env, bytes: &[u8; 64]) -> G1 {
    G1::from_bytes(BytesN::from_array(e, bytes))
}

fn g2(e: &Env, bytes: &[u8; 128]) -> G2 {
    G2::from_bytes(BytesN::from_array(e, bytes))
}

/// Checks a Semaphore v4 proof with public signals [root, code, h(1), h(topic)].
/// `root` and `code` must already be canonical.
pub fn verify(e: &Env, proof: &Proof, root: &BytesN<32>, code: &BytesN<32>, topic: &BytesN<32>) -> bool {
    let mut one = [0u8; 32];
    one[31] = 1;
    let message = semaphore_hash(e, &BytesN::from_array(e, &one));
    let scope = semaphore_hash(e, topic);

    let mut points = Vec::new(e);
    for p in &IC[1..] {
        points.push_back(g1(e, p));
    }
    let scalars = vec![
        e,
        Fr::from_bytes(root.clone()),
        Fr::from_bytes(code.clone()),
        Fr::from_bytes(message),
        Fr::from_bytes(scope),
    ];
    let bn = e.crypto().bn254();
    let x = bn.g1_add(&g1(e, &IC[0]), &bn.g1_msm(points, scalars));
    bn.pairing_check(
        vec![e, -G1::from_bytes(proof.a.clone()), g1(e, &ALPHA), x, G1::from_bytes(proof.c.clone())],
        vec![e, G2::from_bytes(proof.b.clone()), g2(e, &BETA), g2(e, &GAMMA), g2(e, &DELTA)],
    )
}
