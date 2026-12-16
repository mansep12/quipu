use soroban_sdk::{
    contracttype,
    crypto::bn254::{Bn254Fr as Fr, Bn254G1Affine as G1, Bn254G2Affine as G2},
    vec,
    xdr::ToXdr,
    Bytes, BytesN, Env, Vec,
};

/// Groth16 key of the Semaphore v4 circuit (depth 10). `ic` has 5 points.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VerifyingKey {
    pub alpha: BytesN<64>,
    pub beta: BytesN<128>,
    pub gamma: BytesN<128>,
    pub delta: BytesN<128>,
    pub ic: Vec<BytesN<64>>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Proof {
    pub a: BytesN<64>,
    pub b: BytesN<128>,
    pub c: BytesN<64>,
}

pub const PUBLIC_SIGNALS: u32 = 4;

/// Order r of the BN254 scalar field, big endian.
const R: [u8; 32] = [
    0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58, 0x5d,
    0x28, 0x33, 0xe8, 0x48, 0x79, 0xb9, 0x70, 0x91, 0x43, 0xe1, 0xf5, 0x93, 0xf0, 0x00, 0x00, 0x01,
];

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

/// Checks a Semaphore v4 proof with public signals [root, code, h(1), h(topic)].
/// `root` and `code` must already be canonical.
pub fn verify(
    e: &Env,
    vk: &VerifyingKey,
    proof: &Proof,
    root: &BytesN<32>,
    code: &BytesN<32>,
    topic: &BytesN<32>,
) -> bool {
    let mut one = [0u8; 32];
    one[31] = 1;
    let message = semaphore_hash(e, &BytesN::from_array(e, &one));
    let scope = semaphore_hash(e, topic);

    let mut points = Vec::new(e);
    for i in 1..=PUBLIC_SIGNALS {
        points.push_back(G1::from_bytes(vk.ic.get_unchecked(i)));
    }
    let scalars = vec![
        e,
        Fr::from_bytes(root.clone()),
        Fr::from_bytes(code.clone()),
        Fr::from_bytes(message),
        Fr::from_bytes(scope),
    ];
    let bn = e.crypto().bn254();
    let x = bn.g1_add(&G1::from_bytes(vk.ic.get_unchecked(0)), &bn.g1_msm(points, scalars));
    bn.pairing_check(
        vec![
            e,
            -G1::from_bytes(proof.a.clone()),
            G1::from_bytes(vk.alpha.clone()),
            x,
            G1::from_bytes(proof.c.clone()),
        ],
        vec![
            e,
            G2::from_bytes(proof.b.clone()),
            G2::from_bytes(vk.beta.clone()),
            G2::from_bytes(vk.gamma.clone()),
            G2::from_bytes(vk.delta.clone()),
        ],
    )
}
